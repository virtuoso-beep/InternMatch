<?php

namespace App\Services;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Support\AcademicCalendar;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Student profiles → History: what the coordinator does with a student who was never placed when a term ended.
 *
 * - Move to next term: a new enrollment in the chosen term ("Not placed", waiting for endorsement). The old
 *   enrollment stays in History and shows "Moved to <term>". Nothing else is copied (no attendance, logs,
 *   evaluations or documents). Never automatic: only when a coordinator or admin asks.
 * - Not continuing: graduated, dropped or stopped, with the coordinator's reason.
 *
 * Targets are the current or upcoming terms. A move into an ended term is allowed only for the pairs in
 * config('internmatch.move_into_ended_terms') (AY 2025–2026 1st Semester → AY 2025–2026 2nd Semester).
 */
final class TermTransfer
{
    public static function authorize(User $actor): void
    {
        abort_unless(in_array($actor->role, [Role::Coordinator, Role::Admin], true), 403, 'Only coordinators and admins can move students between terms.');
    }

    /** Why this enrollment cannot be moved or closed, or null when it can. */
    public static function blocker(StudentEnrollment $enrollment): ?string
    {
        $enrollment->loadMissing('programTerm.academicTerm');
        $term = $enrollment->programTerm->academicTerm;

        return match (true) {
            $enrollment->term_outcome === 'moved' => 'already moved to another term',
            $enrollment->term_outcome === 'not_continuing' => 'marked as not continuing',
            ($enrollment->status->value ?? $enrollment->status) !== 'enrolled' => 'not enrolled (withdrawn or completed)',
            (bool) $term?->is_active => 'the term has not ended yet',
            $enrollment->placements()->whereIn('status', ['completed', 'incomplete', 'pending', 'approved', 'active'])->exists() => 'already has a placement in that term',
            default => null,
        };
    }

    /**
     * The terms a student of $from can be moved to: current or upcoming (open, not archived, not ended), plus the
     * ended term allowed for $from by config. Test students move only between test terms, real students only between real terms.
     *
     * @return Collection<int, AcademicTerm>
     */
    public static function targets(AcademicTerm $from, bool $synthetic): Collection
    {
        $today = AcademicCalendar::today();
        $exception = config('internmatch.move_into_ended_terms', [])[$from->code] ?? null;

        return AcademicTerm::query()->whereNull('archived_at')->whereKeyNot($from->id)
            ->where(fn ($q) => $q->where(fn ($open) => $open->where('is_active', true)->where(fn ($e) => $e->whereNull('ends_on')->orWhere('ends_on', '>=', $today)))
                ->when($exception, fn ($q) => $q->orWhere('code', $exception)))
            ->where('is_synthetic', $synthetic)
            ->orderBy('starts_on')->get();
    }

    /**
     * Moves each enrollment to $target. A student already in that term is skipped with a message; the others move.
     *
     * @param  Collection<int, StudentEnrollment>  $enrollments
     * @return array{moved: list<array{id:int, new_id:int, name:string}>, skipped: list<array{id:int, name:string, message:string}>}
     */
    public static function move(User $actor, Collection $enrollments, AcademicTerm $target): array
    {
        self::authorize($actor);
        $moved = [];
        $skipped = [];
        foreach ($enrollments as $enrollment) {
            $enrollment->loadMissing('student.user', 'programTerm.academicTerm', 'programTerm.program');
            $name = (string) ($enrollment->student->user?->name ?? $enrollment->student->student_number);
            $from = $enrollment->programTerm->academicTerm;
            if ($reason = self::blocker($enrollment)) {
                $skipped[] = ['id' => $enrollment->id, 'name' => $name, 'message' => "{$name} was not moved: {$reason}."];

                continue;
            }
            if (! self::targets($from, (bool) $enrollment->is_synthetic)->contains('id', $target->id)) {
                $skipped[] = ['id' => $enrollment->id, 'name' => $name, 'message' => "{$name} cannot be moved to ".AcademicCalendar::label($target).'.'];

                continue;
            }
            $already = StudentEnrollment::query()->where('student_id', $enrollment->student_id)
                ->whereIn('program_term_id', ProgramTerm::query()->where('academic_term_id', $target->id)->select('id'))->exists();
            if ($already) {
                $skipped[] = ['id' => $enrollment->id, 'name' => $name, 'message' => "{$name} is already in this term."];

                continue;
            }
            $moved[] = DB::transaction(function () use ($actor, $enrollment, $target, $name) {
                $locked = StudentEnrollment::query()->lockForUpdate()->findOrFail($enrollment->id);
                abort_if($locked->term_outcome !== null, 409, "{$name} was changed by someone else. Refresh and try again.");
                $programTerm = self::programTerm($enrollment->programTerm, $target);
                $new = new StudentEnrollment([
                    'student_id' => $enrollment->student_id, 'program_term_id' => $programTerm->id, 'year_level' => $enrollment->year_level,
                    'required_minutes' => $programTerm->required_minutes ?? $enrollment->required_minutes, 'status' => 'enrolled',
                    'enrolled_on' => AcademicCalendar::today(),
                ]);
                $new->forceFill(['is_synthetic' => (bool) $enrollment->is_synthetic, 'moved_from_enrollment_id' => $enrollment->id])->save();
                $locked->forceFill(['term_outcome' => 'moved', 'term_outcome_at' => now(), 'term_outcome_by' => $actor->id, 'moved_to_enrollment_id' => $new->id,
                    'term_outcome_reason' => 'Moved to '.AcademicCalendar::label($target).' (not placed in '.AcademicCalendar::label($enrollment->programTerm->academicTerm).').'])->save();
                Audit::record($actor, 'enrollment.moved_to_term', $locked, ['to_enrollment_id' => $new->id, 'to_term_id' => $target->id], $enrollment->programTerm->program_id);

                return ['id' => $enrollment->id, 'new_id' => $new->id, 'name' => $name];
            });
        }

        return ['moved' => $moved, 'skipped' => $skipped];
    }

    public static function notContinuing(User $actor, StudentEnrollment $enrollment, string $reason): StudentEnrollment
    {
        self::authorize($actor);
        abort_if($blocker = self::blocker($enrollment), 422, 'This student cannot be marked: '.$blocker.'.');

        return DB::transaction(function () use ($actor, $enrollment, $reason) {
            $enrollment->forceFill(['term_outcome' => 'not_continuing', 'term_outcome_reason' => $reason, 'term_outcome_at' => now(), 'term_outcome_by' => $actor->id])->save();
            Audit::record($actor, 'enrollment.not_continuing', $enrollment, ['reason' => $reason], $enrollment->programTerm->program_id);

            return $enrollment;
        });
    }

    /** The program's term in $target, set up like the old one (same requirements) when it does not exist yet. */
    private static function programTerm(ProgramTerm $source, AcademicTerm $target): ProgramTerm
    {
        $existing = ProgramTerm::query()->where('program_id', $source->program_id)->where('academic_term_id', $target->id)->first();
        if ($existing) {
            return $existing;
        }
        $copy = new ProgramTerm(['program_id' => $source->program_id, 'academic_term_id' => $target->id]);
        $copy->forceFill(['required_minutes' => $source->required_minutes, 'monitoring_rules' => $source->monitoring_rules, 'is_synthetic' => (bool) $target->is_synthetic])->save();
        foreach (DB::table('program_term_requirements')->where('program_term_id', $source->id)->get() as $requirement) {
            DB::table('program_term_requirements')->insert(['program_term_id' => $copy->id, 'requirement_type_id' => $requirement->requirement_type_id,
                'is_required' => $requirement->is_required, 'required_before_deployment' => $requirement->required_before_deployment,
                'due_at' => null, 'scheduled_on' => null, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $copy;
    }
}
