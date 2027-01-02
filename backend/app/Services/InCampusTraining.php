<?php

namespace App\Services;

use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * In-campus training: the batch's UM Training phase (Monitoring settings → Hours and duty), e.g. BSCRIM at UM Tagum
 * College before deployment. The student logs each day (in_campus_logs); the coordinator approves.
 *
 * - Approved hours count toward the required practicum hours when the phase says they count.
 * - When the batch sets required in-campus hours, a student cannot be placed or deployed until approved hours reach them.
 */
class InCampusTraining
{
    /** The batch's UM Training phase (dates, counts, required_hours) or null when the batch has none. */
    public static function phase(?ProgramTerm $term): ?array
    {
        return $term ? HoursPlan::settings($term)['um_training'] : null;
    }

    /** @return array<int, int> approved minutes per enrollment */
    public static function approvedMinutes(array $enrollmentIds): array
    {
        if ($enrollmentIds === []) {
            return [];
        }

        return DB::table('in_campus_logs')->whereIn('student_enrollment_id', $enrollmentIds)->where('status', 'approved')
            ->groupBy('student_enrollment_id')->selectRaw('student_enrollment_id as id, SUM(minutes) as minutes')
            ->pluck('minutes', 'id')->map(fn ($m) => (int) $m)->all();
    }

    /**
     * Approved minutes that count toward the required practicum hours (phase set and "counts" on).
     *
     * @param  Collection<int, StudentEnrollment>  $enrollments  with programTerm loaded
     * @return array<int, int>
     */
    public static function countingMinutes(Collection $enrollments, ?array $approved = null): array
    {
        // No batch with an in-campus phase: nothing to count, no query.
        $withPhase = $enrollments->filter(fn ($e) => self::phase($e->programTerm) !== null);
        if ($withPhase->isEmpty()) {
            return [];
        }
        $approved ??= self::approvedMinutes($withPhase->pluck('id')->all());
        $result = [];
        foreach ($enrollments as $enrollment) {
            $phase = self::phase($enrollment->programTerm);
            $result[$enrollment->id] = $phase && $phase['counts'] ? ($approved[$enrollment->id] ?? 0) : 0;
        }

        return $result;
    }

    /** The reason a student cannot be placed or deployed yet, or null when the training is done (or not required). */
    public static function unmetReason(StudentEnrollment $enrollment, ?int $approvedMinutes = null): ?string
    {
        $phase = self::phase($enrollment->programTerm);
        $required = $phase['required_hours'] ?? null;
        if (! $required) {
            return null;
        }
        $approvedMinutes ??= self::approvedMinutes([$enrollment->id])[$enrollment->id] ?? 0;
        if ($approvedMinutes >= $required * 60) {
            return null;
        }

        return sprintf('In-campus training is not complete yet: %s of %s hours approved.', self::hours($approvedMinutes / 60), self::hours($required));
    }

    /** Summary for screens. */
    public static function summary(StudentEnrollment $enrollment): ?array
    {
        $phase = self::phase($enrollment->programTerm);
        if (! $phase) {
            return null;
        }
        $logs = DB::table('in_campus_logs')->where('student_enrollment_id', $enrollment->id);
        $approved = (int) (clone $logs)->where('status', 'approved')->sum('minutes');
        $pending = (int) (clone $logs)->where('status', 'pending')->sum('minutes');

        return ['starts_on' => $phase['starts_on'], 'ends_on' => $phase['ends_on'], 'counts' => $phase['counts'],
            'required_hours' => $phase['required_hours'], 'approved_hours' => round($approved / 60, 2), 'pending_hours' => round($pending / 60, 2),
            'complete' => self::unmetReason($enrollment, $approved) === null && $phase['required_hours'] !== null,
            'place' => self::place($enrollment)];
    }

    /** The in-campus company of the batch (e.g. UM Tagum College), when one is marked in-campus with slots there. */
    public static function place(StudentEnrollment $enrollment): ?string
    {
        $term = $enrollment->programTerm;

        return DB::table('host_establishments as h')->join('host_program_capacity as c', 'c.host_establishment_id', '=', 'h.id')
            ->where('h.in_campus', true)->whereNull('h.archived_at')
            ->where('c.program_id', $term->program_id)->where('c.academic_term_id', $term->academic_term_id)->value('h.name');
    }

    private static function hours(float $value): string
    {
        return rtrim(rtrim(number_format($value, 2, '.', ''), '0'), '.');
    }
}
