<?php

namespace App\Services;

use App\Http\Controllers\SemesterController;
use App\Models\AcademicTerm;
use App\Models\ProgramTerm;
use App\Models\User;
use Illuminate\Support\Facades\Auth;

/**
 * Real changes reach Test data (user rule, 2026-12-15): when a REAL semester or a REAL batch's settings are edited,
 * the same change is made to its test twin, so Test data always behaves like Real data.
 *
 * - The twin of a real semester is the one test semester (not archived) with the same academic year and semester
 *   (1st, 2nd or Summer). No twin, or more than one, means nothing is copied.
 * - The twin of a real batch is the batch of the same program in the twin semester. It is never created here.
 * - Only settings are copied, never students, records or anything added or imported: those stay in their own world.
 * - Test never changes Real: a test record's change is never copied anywhere.
 */
class TestTwin
{
    /** Semester fields that follow the real semester. */
    public const SEMESTER_FIELDS = ['academic_year', 'name', 'starts_on', 'ends_on', 'dates_approximate', 'is_active'];

    /** Batch settings that follow the real batch (hours, on/off, monitoring rules, program features and schedule). */
    public const BATCH_FIELDS = ['is_active', 'required_minutes', 'monitoring_rules', 'program_features'];

    public static function semesterOf(AcademicTerm $real): ?AcademicTerm
    {
        if ($real->is_synthetic) {
            return null;
        }
        $which = SemesterController::semesterOf($real);
        $twins = AcademicTerm::query()->where('is_synthetic', true)->whereNull('archived_at')
            ->where('academic_year', $real->academic_year)->get()
            ->filter(fn (AcademicTerm $t) => SemesterController::semesterOf($t) === $which);

        return $twins->count() === 1 ? $twins->first() : null;
    }

    public static function batchOf(ProgramTerm $real): ?ProgramTerm
    {
        if ($real->is_synthetic || ! $real->academicTerm) {
            return null;
        }
        $semester = self::semesterOf($real->academicTerm);

        return $semester ? ProgramTerm::where('academic_term_id', $semester->id)->where('program_id', $real->program_id)->first() : null;
    }

    /** After a real semester was saved: copy the changed fields to its twin. */
    public static function semesterChanged(AcademicTerm $real): void
    {
        $changed = array_intersect_key($real->getChanges(), array_flip(self::SEMESTER_FIELDS));
        // The twin is found by what the semester WAS (its year or name may be the thing that changed).
        $before = (new AcademicTerm)->forceFill(['academic_year' => $real->getOriginal('academic_year'), 'name' => $real->getOriginal('name'), 'is_synthetic' => false]);
        $twin = $changed ? self::semesterOf($before) : null;
        if (! $twin) {
            return;
        }
        $values = [];
        foreach (array_keys($changed) as $field) {
            $values[$field] = $real->getAttribute($field);
        }
        $twin->forceFill($values)->saveQuietly();
        self::audit('academic_term.copied_to_test', $twin, ['from_real_semester' => $real->id, 'fields' => array_keys($values)]);
    }

    /** After a real batch was saved: copy the changed settings to its twin. */
    public static function batchChanged(ProgramTerm $real): void
    {
        $changed = array_intersect_key($real->getChanges(), array_flip(self::BATCH_FIELDS));
        $twin = $changed ? self::batchOf($real) : null;
        if (! $twin) {
            return;
        }
        $values = [];
        foreach (array_keys($changed) as $field) {
            $values[$field] = $real->getAttribute($field);
        }
        $twin->forceFill($values)->saveQuietly();
        self::audit('program_term.copied_to_test', $twin, ['from_real_batch' => $real->id, 'fields' => array_keys($values)], $twin->program_id);
    }

    private static function audit(string $action, AcademicTerm|ProgramTerm $twin, array $changes, ?int $programId = null): void
    {
        $actor = Auth::user();
        if ($actor instanceof User) {
            Audit::record($actor, $action, $twin, $changes, $programId);
        }
    }
}
