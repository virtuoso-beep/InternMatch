<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\PlacementStatus;
use App\Enums\Role;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Support\AcademicCalendar;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Starting and closing a deployment. Start: an approved placement becomes active from its start date.
 * Closing takes two coordinator steps:
 * 1. Certify hours: the coordinator confirms the supervisor-certified total. No log may still be pending,
 *    and after this the student cannot add or change logs and the supervisor cannot review them.
 * 2. End deployment: the placement becomes completed. Chat for that deployment turns read-only
 *    (ChatAccess::writable requires an active placement), so the supervisor can no longer send messages.
 *
 * Scope: a coordinator assigned to the placement's program and term, or an admin.
 */
class PlacementCompletion
{
    /** Start the deployment: an approved placement becomes active on or after its start date. */
    public static function start(User $actor, int $placementId): Placement
    {
        return DB::transaction(function () use ($actor, $placementId) {
            $placement = self::lock($actor, $placementId);
            abort_unless($placement->status === PlacementStatus::Approved, 409, 'Only an approved placement can be started.');
            // Requirements can change after approval (an approval undone, a document returned): check again now.
            $problems = self::startProblems(collect([$placement]))[$placement->id];
            abort_if($problems !== [], 422, (string) reset($problems));
            $placement->forceFill(['status' => PlacementStatus::Active])->save();
            Audit::record($actor, 'placement.started', $placement, [], $placement->studentEnrollment->programTerm->program_id);
            $body = 'The deployment at '.$placement->hostEstablishment->name.' has started. Time logs and journals can now be submitted.';
            $placement->studentEnrollment->student->user->notify(new PortalNotification('Deployment started', $body));
            $placement->supervisor?->notify(new PortalNotification('Deployment started', $body));

            return $placement;
        });
    }

    /**
     * Why each approved placement cannot start today, in the order they are told; empty when it can. start() and the
     * Internship Progress page use the same list, so the page never promises what the button would refuse.
     *
     * @param  Collection<int, Placement>  $placements
     * @return array<int, array<string, string>> per placement id: code => message
     */
    public static function startProblems(Collection $placements): array
    {
        if ($placements->isEmpty()) {
            return [];
        }
        $enrollments = new EloquentCollection($placements->map(fn (Placement $p) => $p->studentEnrollment)->unique('id')->values()->all());
        $enrollments->loadMissing('programTerm.program');
        $dean = DeanApprovals::placementBlocks($placements->pluck('id')->all());
        $unmet = app(PlacementReadiness::class)->unmetRequirementsForMany($enrollments);
        $inCampus = InCampusTraining::approvedMinutes($enrollments->filter(fn ($e) => InCampusTraining::phase($e->programTerm) !== null)->pluck('id')->all());
        $certified = PlacementReadiness::certifiedMinutes($enrollments->pluck('id')->all());
        $today = now(config('internmatch.timezone'))->toDateString();
        $result = [];
        foreach ($placements as $placement) {
            $enrollment = $enrollments->firstWhere('id', $placement->student_enrollment_id);
            $required = (int) $enrollment->programTerm->program->required_ojt_hours;
            // Health checks this program requires (switched on in Monitoring settings → Program features).
            $clearances = ProgramFeatures::pendingClearances($enrollment);
            // The in-campus training comes first when the batch sets required in-campus hours.
            $training = InCampusTraining::unmetReason($enrollment, $inCampus[$enrollment->id] ?? 0);
            $result[$placement->id] = array_filter([
                'supervisor' => $placement->supervisor_id ? null : 'Assign a supervisor to this placement before starting the deployment.',
                'dean' => $dean[$placement->id] ?? null,
                'not_yet' => $placement->starts_on === null || $placement->starts_on->toDateString() > $today
                    ? 'The deployment cannot start before its start date ('.$placement->starts_on?->toDateString().').' : null,
                'period_ended' => $placement->ends_on !== null && $placement->ends_on->toDateString() < $today ? 'The placement period has already ended.' : null,
                'not_enrolled' => $enrollment->status->value === 'enrolled' ? null : 'The student is no longer enrolled, so the deployment cannot start.',
                'documents' => $unmet[$enrollment->id] === [] ? null
                    : 'The deployment cannot start until these requirements are approved: '.implode(', ', $unmet[$enrollment->id]).'.',
                'clearances' => $clearances === [] ? null
                    : 'The deployment cannot start until these are marked Cleared in Student profiles: '.implode(', ', $clearances).'.',
                'in_campus' => $training === null ? null : 'The deployment cannot start yet. '.$training,
                'hours_done' => $required > 0 && ($certified[$enrollment->id] ?? 0) >= $required * 60
                    ? 'This student has already completed the required '.$required.' internship hours.' : null,
            ], fn ($message) => $message !== null);
        }

        return $result;
    }

    /** Both closing steps in one go: certify the hours, then end the deployment. If either is refused, nothing changes. */
    public static function finish(User $actor, int $placementId): Placement
    {
        return DB::transaction(function () use ($actor, $placementId) {
            if (self::lock($actor, $placementId)->hours_certified_at === null) {
                self::certifyHours($actor, $placementId);
            }

            return self::end($actor, $placementId);
        });
    }

    public static function certifyHours(User $actor, int $placementId): Placement
    {
        return DB::transaction(function () use ($actor, $placementId) {
            $placement = self::lock($actor, $placementId);
            abort_unless($placement->status === PlacementStatus::Active, 409, 'Only an active deployment can have its hours certified.');
            abort_if($placement->hours_certified_at !== null, 409, 'Hours for this deployment are already certified.');
            $logs = TimeLog::where('placement_id', $placement->id);
            abort_if((clone $logs)->where('status', 'pending')->exists(), 409, 'Some attendance records are still pending. The supervisor must approve or reject them first.');
            abort_if((clone $logs)->where('status', 'disputed')->exists(), 409, 'Some attendance records are disputed. Decide them first (Approve or Return).');
            $minutes = (int) (clone $logs)->where('status', 'verified')->sum('credited_minutes');
            $placement->forceFill(['hours_certified_at' => now(), 'hours_certified_by' => $actor->id, 'certified_minutes' => $minutes])->save();
            Audit::record($actor, 'placement.hours_certified', $placement, ['certified_minutes' => $minutes], $placement->studentEnrollment->programTerm->program_id);
            $placement->studentEnrollment->student->user->notify(new PortalNotification('Hours certified', 'Your coordinator certified '.round($minutes / 60, 2).' hours for your deployment.'));

            return $placement;
        });
    }

    public static function end(User $actor, int $placementId): Placement
    {
        return DB::transaction(function () use ($actor, $placementId) {
            $placement = self::lock($actor, $placementId);
            abort_unless($placement->status === PlacementStatus::Active, 409, 'Only an active deployment can be ended.');
            abort_if($placement->hours_certified_at === null, 409, 'Certify the hours before ending the deployment.');
            $required = $placement->studentEnrollment->programTerm->program->required_ojt_hours;
            // Hours certified at earlier placements of the same enrollment count too (a student who moved company).
            $total = $placement->certified_minutes + self::earlierMinutes($placement);
            abort_if($required !== null && $total < $required * 60, 422,
                'Certified hours ('.round($total / 60, 2).') are below the required '.$required.' hours. End it as incomplete instead, so the student can finish the remaining hours at another placement.');
            // Completed means everything is done: all required documents approved and both official evaluations in.
            $unmet = app(PlacementReadiness::class)->unmetForCompletion($placement->studentEnrollment);
            abort_if($unmet !== [], 422, 'The internship cannot be marked Completed until these requirements are approved: '.implode(', ', $unmet).'.');
            $missing = self::missingEvaluations($placement);
            abort_if($missing !== [], 422, 'The internship cannot be marked Completed until '.implode(' and ', $missing).(count($missing) > 1 ? ' are' : ' is').' submitted.');
            $placement->forceFill(['status' => PlacementStatus::Completed, 'completed_at' => now(), 'completed_by' => $actor->id])->save();
            Audit::record($actor, 'placement.completed', $placement, ['certified_minutes' => $placement->certified_minutes], $placement->studentEnrollment->programTerm->program_id);
            $title = 'Deployment ended';
            $body = 'The deployment at '.$placement->hostEstablishment->name.' is complete. Chat for this deployment is now read-only.';
            $placement->studentEnrollment->student->user->notify(new PortalNotification($title, $body));
            $placement->supervisor?->notify(new PortalNotification($title, $body));

            return $placement;
        });
    }

    /**
     * End a deployment before the required hours (student stopped, company closed, term ended). The certified
     * hours are kept and still count; the student can be placed again for the remaining hours.
     */
    public static function endIncomplete(User $actor, int $placementId, string $reason): Placement
    {
        return DB::transaction(function () use ($actor, $placementId, $reason) {
            $placement = self::lock($actor, $placementId);
            abort_unless($placement->status === PlacementStatus::Active, 409, 'Only an active deployment can be ended as incomplete.');
            // Only supervisor-certified logs count; logs still pending are left out.
            $minutes = (int) TimeLog::where('placement_id', $placement->id)->where('status', 'verified')->sum('credited_minutes');
            $placement->forceFill([
                'status' => PlacementStatus::Incomplete, 'completed_at' => now(), 'completed_by' => $actor->id, 'closure_reason' => $reason,
                'certified_minutes' => $minutes, 'hours_certified_at' => $placement->hours_certified_at ?? now(), 'hours_certified_by' => $placement->hours_certified_by ?? $actor->id,
            ])->save();
            $required = (int) $placement->studentEnrollment->programTerm->program->required_ojt_hours;
            $done = $minutes + self::earlierMinutes($placement);
            $left = max(0, $required * 60 - $done);
            Audit::record($actor, 'placement.ended_incomplete', $placement, ['certified_minutes' => $minutes, 'remaining_minutes' => $left, 'reason' => $reason], $placement->studentEnrollment->programTerm->program_id);
            $body = 'The deployment at '.$placement->hostEstablishment->name.' ended before the required hours. '
                .round($done / 60, 2).' of '.$required.' hours are certified; '.round($left / 60, 2).' hours remain. Your coordinator will arrange where to finish them.';
            $placement->studentEnrollment->student->user->notify(new PortalNotification('Deployment ended as incomplete', $body));
            $placement->supervisor?->notify(new PortalNotification('Deployment ended as incomplete', 'The deployment of '.$placement->studentEnrollment->student->user->name.' at '.$placement->hostEstablishment->name.' ended early. Chat for it is now read-only.'));

            return $placement;
        });
    }

    /**
     * The official evaluations a completed internship needs: the supervisor's evaluation of the intern
     * (F-13050-010 where the program uses it) and the intern's evaluation of the company (F-13050-026).
     *
     * @return list<string> what is still missing, in plain words
     */
    public static function missingEvaluations(Placement $placement): array
    {
        return array_values(self::missingEvaluationsForMany(collect([$placement]))[$placement->id]);
    }

    /**
     * @param  Collection<int, Placement>  $placements
     * @return array<int, array<string, string>> per placement id: supervisor|student => what is missing
     */
    public static function missingEvaluationsForMany(Collection $placements): array
    {
        $submitted = Evaluation::query()->whereIn('placement_id', $placements->pluck('id'))->where('status', 'submitted')->with('evaluationRubric:id,code')->get()->groupBy('placement_id');
        $rubrics = EvaluationRubric::query()->whereIn('id', $placements->map(fn (Placement $p) => $p->studentEnrollment->programTerm->program->evaluation_rubric_id)->filter()->unique())->pluck('code', 'id');
        $result = [];
        foreach ($placements as $placement) {
            $rubricId = $placement->studentEnrollment->programTerm->program->evaluation_rubric_id;
            $official = $rubricId !== null && ($rubrics[$rubricId] ?? null) === EvaluationRubric::STUDENT_FORM;
            $mine = $submitted->get($placement->id, collect());
            $missing = [];
            $bySupervisor = $mine->contains(fn (Evaluation $e) => ! EvaluationRubric::isHtePeriod($e->period)
                && (! $official || $e->evaluationRubric?->code === EvaluationRubric::STUDENT_FORM));
            if (! $bySupervisor) {
                $missing['supervisor'] = $official ? "the supervisor's Individual Practicum Evaluation (F-13050-010)" : "the supervisor's evaluation";
            }
            if (! $mine->contains(fn (Evaluation $e) => $e->evaluationRubric?->code === EvaluationRubric::HTE_FORM)) {
                $missing['student'] = "the intern's HTE Evaluation (F-13050-026)";
            }
            $result[$placement->id] = $missing;
        }

        return $result;
    }

    /** Certified minutes from the enrollment's other, finished placements. */
    /**
     * Extend an internship that ended before the required hours: the student continues at the same company, with
     * the same supervisor and agreement, from today to $endsOn, for the hours still owed. The hours already
     * certified keep counting. Allowed after the student's own term has ended (they stay in the current lists).
     */
    public static function extend(User $actor, int $placementId, string $endsOn, ?string $note = null): Placement
    {
        return DB::transaction(function () use ($actor, $placementId, $endsOn, $note) {
            $placement = self::lock($actor, $placementId);
            abort_unless($placement->status === PlacementStatus::Incomplete, 409, 'Only an internship that ended before the required hours can be extended.');
            $enrollment = $placement->studentEnrollment;
            abort_if($enrollment->term_outcome !== null, 409, 'This student was moved to another term or marked as not continuing.');
            abort_if(Placement::query()->where('student_enrollment_id', $enrollment->id)->whereIn('status', ['pending', 'approved', 'active', 'completed'])->exists(),
                409, 'This student already has a current or completed internship.');
            $required = (int) $enrollment->programTerm->program->required_ojt_hours * 60;
            $done = (int) $placement->certified_minutes + self::earlierMinutes($placement);
            $left = max(0, $required - $done);
            abort_if($left === 0, 409, 'The required hours are already complete.');
            $today = AcademicCalendar::today();
            abort_if($endsOn < $today, 422, 'The new end date cannot be in the past.');
            abort_if($placement->hostEstablishment?->archived_at !== null, 409, 'The company is archived. Restore it, or place the student at another company.');
            $moa = $placement->moa;
            if ($placement->hostEstablishment?->in_campus && $moa && $moa->archived_at === null) {
                // In-campus sites need no agreement: their placeholder record simply widens to the new end date.
                $moa->expires_on && $moa->expires_on->toDateString() < $endsOn && $moa->forceFill(['expires_on' => $endsOn])->save();
            } else {
                abort_unless($moa && $moa->archived_at === null && $moa->expires_on && $moa->expires_on->toDateString() >= $endsOn, 422,
                    'The agreement with this company does not cover the new dates. Renew the agreement or choose an earlier end date.');
            }
            $extension = new Placement;
            $extension->forceFill([
                'student_enrollment_id' => $enrollment->id, 'host_establishment_id' => $placement->host_establishment_id, 'opportunity_id' => $placement->opportunity_id,
                'moa_id' => $placement->moa_id, 'supervisor_id' => $placement->supervisor_id, 'status' => PlacementStatus::Active,
                'starts_on' => $today, 'ends_on' => $endsOn, 'is_synthetic' => (bool) $placement->is_synthetic,
            ])->save();
            Audit::record($actor, 'placement.extended', $extension, ['from_placement_id' => $placement->id, 'remaining_minutes' => $left, 'ends_on' => $endsOn, 'note' => $note],
                $enrollment->programTerm->program_id);
            $hours = round($left / 60, 2);
            $enrollment->student->user?->notify(new PortalNotification('Internship extended',
                'Your internship at '.$placement->hostEstablishment->name.' continues until '.$endsOn.' to finish the remaining '.$hours.' hours.'));
            $placement->supervisor?->notify(new PortalNotification('Internship extended',
                ($enrollment->student->user?->name ?? 'The intern').' continues at your company until '.$endsOn.' to finish the remaining '.$hours.' hours.'));

            return $extension;
        });
    }

    private static function earlierMinutes(Placement $placement): int
    {
        // Approved in-campus training hours count too when the batch says so, and so do earlier semesters.
        return (int) Placement::query()->where('student_enrollment_id', $placement->student_enrollment_id)->whereKeyNot($placement->id)
            ->whereIn('status', ['completed', 'incomplete'])->sum('certified_minutes')
            + (InCampusTraining::countingMinutes(collect([$placement->studentEnrollment]))[$placement->student_enrollment_id] ?? 0)
            + EarlierHours::minutes($placement->student_enrollment_id);
    }

    private static function lock(User $actor, int $placementId): Placement
    {
        abort_unless($actor->status === AccountStatus::Active && in_array($actor->role, [Role::Admin, Role::Coordinator], true), 403);
        $placement = PlacementAccess::query($actor)->findOrFail($placementId);
        abort_if($actor->role === Role::Coordinator && ! $actor->isAssignedToProgramTerm($placement->studentEnrollment->program_term_id), 403);
        StudentEnrollment::whereKey($placement->student_enrollment_id)->lockForUpdate()->firstOrFail();

        return Placement::whereKey($placement->id)->lockForUpdate()->firstOrFail();
    }
}
