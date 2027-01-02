<?php

namespace App\Services;

use App\Enums\EnrollmentStatus;
use App\Enums\SubmissionStatus;
use App\Models\EventAttendance;
use App\Models\Placement;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Why an enrollment cannot be allocated yet. The batch methods load requirements, submissions, attendance
 * and placements once for any number of enrollments, so lists do not run queries per student.
 */
class PlacementReadiness
{
    public function reasons(StudentEnrollment $enrollment, ?int $exceptPlacementId = null): array
    {
        return $this->reasonsForMany(new Collection([$enrollment]), $exceptPlacementId)[$enrollment->id];
    }

    /** Certified minutes per enrollment from the last reasonsForMany() call (no extra query). */
    public array $lastMinutes = [];

    /** @return array<int, list<string>> reasons keyed by enrollment id */
    public function reasonsForMany(Collection $enrollments, ?int $exceptPlacementId = null): array
    {
        if ($enrollments->isEmpty()) {
            return [];
        }
        $enrollments->loadMissing('programTerm.program');
        $requirements = $this->requirementsFor($enrollments);
        $unmet = $this->unmetFor($enrollments, $requirements);
        // One query for both: does the enrollment already have a placement, and how many hours are certified.
        $current = "'pending', 'approved', 'active', 'completed'";
        $facts = DB::table('placements as p')
            ->leftJoin('time_logs as l', fn ($join) => $join->on('l.placement_id', '=', 'p.id')->where('l.status', 'verified'))
            ->whereIn('p.student_enrollment_id', $enrollments->modelKeys())
            ->groupBy('p.student_enrollment_id')
            ->selectRaw('p.student_enrollment_id as id, MAX(CASE WHEN p.status IN ('.$current.') AND p.id <> ? THEN 1 ELSE 0 END) as placed, COALESCE(SUM(l.credited_minutes), 0) as minutes', [$exceptPlacementId ?? 0])
            ->get()->keyBy('id');
        $placed = $facts->filter(fn ($row) => (int) $row->placed === 1);
        $hoursDone = $facts->map(fn ($row) => (int) $row->minutes)->all();
        // Approved in-campus training hours: they count toward the required hours when the batch says so.
        // One query, and only when a batch on the list has an in-campus phase.
        $withPhase = $enrollments->filter(fn ($e) => InCampusTraining::phase($e->programTerm) !== null);
        $inCampus = $withPhase->isEmpty() ? [] : InCampusTraining::approvedMinutes($withPhase->modelKeys());
        foreach (InCampusTraining::countingMinutes($enrollments, $inCampus) as $id => $minutes) {
            if ($minutes > 0) {
                $hoursDone[$id] = ($hoursDone[$id] ?? 0) + $minutes;
            }
        }
        // Hours from the student's earlier semesters of the same practicum count too.
        foreach (EarlierHours::minutesForMany($enrollments->modelKeys()) as $id => $minutes) {
            $hoursDone[$id] = ($hoursDone[$id] ?? 0) + $minutes;
        }
        $this->lastMinutes = $hoursDone + $this->lastMinutes;

        $result = [];
        foreach ($enrollments as $enrollment) {
            $reasons = [];
            $term = $enrollment->programTerm;
            if ($enrollment->status !== EnrollmentStatus::Enrolled) {
                $reasons[] = 'Enrollment is not active.';
            }
            if (! $term->program->required_ojt_hours) {
                $reasons[] = 'Program OJT hours have not been approved.';
            }
            if ($term->program->code === 'BSIT' && $enrollment->year_level !== 4) {
                $reasons[] = 'BSIT placement requires fourth-year enrollment.';
            }
            if (! $enrollment->academic_eligibility_confirmed || ! $enrollment->eligibility_confirmed_at) {
                $reasons[] = 'Coordinator academic eligibility confirmation is missing or negative.';
            }
            $required = (int) $term->program->required_ojt_hours;
            if ($required > 0 && ($hoursDone[$enrollment->id] ?? 0) >= $required * 60) {
                $reasons[] = 'The required internship hours are already completed for this enrollment.';
            }
            if ($placed->has($enrollment->id)) {
                $reasons[] = 'Enrollment already has a current or completed placement.';
            }
            if ($requirements->get($enrollment->program_term_id, collect())->isEmpty()) {
                $reasons[] = 'No pre-deployment requirements have been configured for this cohort.';
            }
            foreach ($unmet[$enrollment->id] as $name) {
                $reasons[] = $name.' requires approval or confirmed attendance.';
            }
            // Deployment waits for the in-campus training (the batch's UM Training phase) when it sets required hours.
            if ($reason = InCampusTraining::unmetReason($enrollment, $inCampus[$enrollment->id] ?? 0)) {
                $reasons[] = $reason;
            }
            $result[$enrollment->id] = $reasons;
        }

        return $result;
    }

    /**
     * Certified (supervisor-verified) minutes per enrollment, across all of its placements, with the hours the
     * student brings from earlier semesters of the same practicum.
     *
     * @param  list<int>  $enrollmentIds
     * @return array<int, int>
     */
    public static function certifiedMinutes(array $enrollmentIds): array
    {
        $minutesById = self::ownMinutes($enrollmentIds);
        foreach (EarlierHours::minutesForMany($enrollmentIds) as $id => $minutes) {
            $minutesById[$id] = ($minutesById[$id] ?? 0) + $minutes;
        }

        return $minutesById;
    }

    /**
     * Certified minutes of each enrollment alone, without earlier semesters.
     *
     * @param  list<int>  $enrollmentIds
     * @return array<int, int>
     */
    public static function ownMinutes(array $enrollmentIds): array
    {
        if ($enrollmentIds === []) {
            return [];
        }

        $minutesById = DB::table('time_logs as l')->join('placements as p', 'p.id', '=', 'l.placement_id')
            ->whereIn('p.student_enrollment_id', $enrollmentIds)->where('l.status', 'verified')
            ->groupBy('p.student_enrollment_id')->selectRaw('p.student_enrollment_id as id, SUM(COALESCE(l.credited_minutes, 0)) as minutes')
            ->pluck('minutes', 'id')->map(fn ($m) => (int) $m)->all();
        // Approved in-campus training hours count too when the batch says so.
        $counting = InCampusTraining::countingMinutes(StudentEnrollment::with('programTerm')->whereIn('id', $enrollmentIds)->get());
        foreach ($counting as $id => $minutes) {
            if ($minutes > 0) {
                $minutesById[$id] = ($minutesById[$id] ?? 0) + $minutes;
            }
        }

        return $minutesById;
    }

    /** Names of required pre-deployment requirements that are not yet approved or attended. */
    public function unmetRequirements(StudentEnrollment $enrollment): array
    {
        return $this->unmetRequirementsForMany(new Collection([$enrollment]))[$enrollment->id];
    }

    /** @return array<int, list<string>> unmet requirement names keyed by enrollment id */
    public function unmetRequirementsForMany(Collection $enrollments): array
    {
        return $enrollments->isEmpty() ? [] : $this->unmetFor($enrollments, $this->requirementsFor($enrollments));
    }

    /**
     * Every required requirement (also those due during the internship, such as the weekly accomplishment report)
     * that is not approved yet: an internship can only be marked Completed when this list is empty. The weekly
     * accomplishment report is also met by an approved weekly report for every week worked (see WeeklyReports).
     *
     * @return list<string>
     */
    public function unmetForCompletion(StudentEnrollment $enrollment): array
    {
        return $this->unmetForCompletionMany(new Collection([$enrollment]))[$enrollment->id];
    }

    /** @return array<int, list<string>> unmetForCompletion() keyed by enrollment id */
    public function unmetForCompletionMany(Collection $enrollments): array
    {
        if ($enrollments->isEmpty()) {
            return [];
        }
        $requirements = $this->requirementsFor($enrollments, false);
        $unmet = $this->unmetFor($enrollments, $requirements);
        // Students whose weekly report requirement is open and who sent no file for it: approved weekly reports can meet it.
        $weekly = [];
        foreach ($enrollments as $enrollment) {
            $requirement = $requirements->get($enrollment->program_term_id, collect())->firstWhere('requirementType.code', RequirementType::WEEKLY_REPORT);
            if ($requirement && in_array($requirement->requirementType->name, $unmet[$enrollment->id], true)) {
                $weekly[$enrollment->id] = $requirement;
            }
        }
        if ($weekly === []) {
            return $unmet;
        }
        $sent = RequirementSubmission::whereIn('student_enrollment_id', array_keys($weekly))->whereIn('program_term_requirement_id', collect($weekly)->pluck('id')->unique())
            ->pluck('student_enrollment_id')->flip();
        $weekly = array_filter($weekly, fn ($id) => ! $sent->has($id), ARRAY_FILTER_USE_KEY);
        foreach (WeeklyReports::everyWeekApproved(array_keys($weekly)) as $id => $doneOn) {
            $unmet[$id] = array_values(array_diff($unmet[$id], [$weekly[$id]->requirementType->name]));
        }

        return $unmet;
    }

    /** Required requirements (by default only those due before deployment) grouped by program term, in id order. */
    private function requirementsFor(Collection $enrollments, bool $beforeDeploymentOnly = true): \Illuminate\Support\Collection
    {
        return ProgramTermRequirement::query()
            ->whereIn('program_term_id', $enrollments->pluck('program_term_id')->unique()->values())
            ->where('is_required', true)->when($beforeDeploymentOnly, fn ($query) => $query->where('required_before_deployment', true))
            ->with('requirementType')->orderBy('id')->get()
            ->groupBy('program_term_id');
    }

    private function unmetFor(Collection $enrollments, \Illuminate\Support\Collection $requirements): array
    {
        $ids = $enrollments->modelKeys();
        $attended = EventAttendance::query()->whereIn('student_enrollment_id', $ids)->whereNotNull('confirmed_at')
            ->get(['student_enrollment_id', 'program_term_requirement_id'])
            ->mapWithKeys(fn ($a) => [$a->student_enrollment_id.':'.$a->program_term_requirement_id => true]);
        // Latest revision wins: ordered ascending, later rows overwrite earlier ones.
        $latest = [];
        RequirementSubmission::query()->whereIn('student_enrollment_id', $ids)->orderBy('revision')->orderBy('id')
            ->get(['id', 'student_enrollment_id', 'program_term_requirement_id', 'revision', 'status'])
            ->each(function ($submission) use (&$latest) {
                $latest[$submission->student_enrollment_id.':'.$submission->program_term_requirement_id] = $submission->status;
            });

        // The endorsement letter is uploaded by the coordinator for a group, not submitted by the student.
        $endorsed = $requirements->flatten()->contains(fn ($r) => (bool) $r->requirementType->coordinator_provided)
            ? Endorsements::receivedOn($ids) : [];

        $unmet = [];
        foreach ($enrollments as $enrollment) {
            $unmet[$enrollment->id] = [];
            foreach ($requirements->get($enrollment->program_term_id, collect()) as $requirement) {
                $key = $enrollment->id.':'.$requirement->id;
                $complete = match (true) {
                    (bool) $requirement->requirementType->coordinator_provided => isset($endorsed[$enrollment->id]),
                    $requirement->requirementType->kind === 'event' => isset($attended[$key]),
                    default => ($latest[$key] ?? null) === SubmissionStatus::Approved,
                };
                if (! $complete) {
                    $unmet[$enrollment->id][] = $requirement->requirementType->name;
                }
            }
        }

        return $unmet;
    }
}
