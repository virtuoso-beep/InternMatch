<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\EventAttendance;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Services\Endorsements;
use App\Services\StudentAccess;
use App\Services\WeeklyReports;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Coordinator and admin requirement tracking: one page of enrollments with their requirements, submissions
 * and event attendance, loaded in a fixed number of queries. Replaces one request per enrollment.
 *
 * Scope follows StudentAccess (coordinator: own programs; admin: all). Synthetic records are hidden unless
 * "Include synthetic data" is switched on.
 */
class RequirementTrackingController extends Controller
{
    public function __invoke(Request $request)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Coordinator, Role::Admin], true), 403);
        $filters = $request->validate([
            'program_term_id' => ['nullable', 'integer'],
            'search' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:50'],
            // Student filter over every student in scope (not one page): needs_review, missing or complete.
            'show' => ['nullable', 'in:needs_review,missing,no_letter,complete'],
        ]);
        $hideSynthetic = SyntheticData::excluded($request);
        $scope = fn () => AcademicCalendar::scope($request, StudentAccess::enrollments($user))
            ->where('student_enrollments.is_synthetic', ! $hideSynthetic)
            ->when($filters['program_term_id'] ?? null, fn ($query, $id) => $query->where('program_term_id', $id))
            ->when(trim($filters['search'] ?? ''), fn ($query, $search) => $query->whereHas('student', fn ($student) => $student
                ->where('student_number', 'like', "%{$search}%")
                ->orWhereHas('user', fn ($u) => $u->withTrashed()->where('name', 'like', "%{$search}%"))));
        $facts = $this->facts($scope);
        $states = $this->studentStates($facts);
        $show = $filters['show'] ?? null;
        $page = $scope()
            ->when($show, fn ($query) => $query->whereIn('student_enrollments.id', array_keys(array_filter($states, fn ($s) => $s[$show]))))
            ->with([
                'student:id,user_id,student_number',
                'student.user' => fn ($query) => $query->withTrashed()->select('id', 'name'),
                'programTerm:id,program_id,academic_term_id',
                'programTerm.program:id,code',
                'programTerm.academicTerm:id,code,name',
                'programTerm.requirements.requirementType:id,code,name,kind,coordinator_provided',
                'requirementSubmissions' => fn ($query) => $query->orderByDesc('revision'),
                'requirementSubmissions.document:id,original_name,mime_type',
                'currentPlacement:id,student_enrollment_id,host_establishment_id,status',
                'currentPlacement.hostEstablishment:id,name',
                'requirementSubmissions.reviews:id,requirement_submission_id,decision,comments,reviewed_at',
            ])
            ->orderByDesc('enrolled_on')->orderBy('id')
            ->paginate($filters['per_page'] ?? 20);

        $attendances = EventAttendance::whereIn('student_enrollment_id', $page->getCollection()->modelKeys())->get()->groupBy('student_enrollment_id');
        $endorsed = Endorsements::receivedOn($page->getCollection()->modelKeys());
        $waiting = Endorsements::waitingOn($page->getCollection()->modelKeys());
        $reports = $facts[6];
        // The letter itself (newest one covering the student), so the review dialog can preview it.
        $letters = DB::table('endorsement_student as s')->join('endorsements as e', 'e.id', '=', 's.endorsement_id')
            ->leftJoin('documents as d', 'd.id', '=', 'e.document_id')
            ->whereIn('s.student_enrollment_id', $page->getCollection()->modelKeys())
            ->orderBy('e.received_on')->orderBy('e.id')
            ->get(['s.student_enrollment_id', 'e.id', 'e.host_establishment_id', 'd.original_name', 'd.mime_type'])->keyBy('student_enrollment_id');
        $page->through(fn (StudentEnrollment $enrollment) => [
            'id' => $enrollment->id,
            'is_synthetic' => (bool) $enrollment->is_synthetic,
            'student' => ['student_number' => $enrollment->student?->student_number, 'user' => ['name' => $enrollment->student?->user?->name ?? 'Archived student account']],
            'program_term' => ['program' => ['code' => $enrollment->programTerm->program->code], 'academic_term' => ['name' => $enrollment->programTerm->academicTerm->name]],
            'requirements' => $enrollment->programTerm->requirements,
            'submissions' => $enrollment->requirementSubmissions,
            'attendances' => $attendances->get($enrollment->id, collect())->values(),
            // Received date of the endorsement letter covering this student (coordinator-provided requirement).
            'endorsement_received_on' => $endorsed[$enrollment->id] ?? null,
            // Finished internship with every weekly report approved (see WeeklyReports).
            'weekly_reports_done_on' => $reports[$enrollment->id] ?? null,
            'internship_completed' => isset($facts[5][$enrollment->id]),
            // A letter uploaded but still waiting for the Dean (it counts only after the Dean approves it).
            'endorsement_waiting_on' => isset($endorsed[$enrollment->id]) ? null : ($waiting[$enrollment->id] ?? null),
            'endorsement_letter' => ($l = $letters->get($enrollment->id)) ? ['id' => $l->id, 'host_id' => $l->host_establishment_id, 'file_name' => $l->original_name, 'file_mime' => $l->mime_type] : null,
            // The company the student is placed at (approved or active), for uploading the endorsement letter.
            'placement_host' => in_array($enrollment->currentPlacement?->status?->value, ['approved', 'active'], true)
                ? $enrollment->currentPlacement->hostEstablishment?->only(['id', 'name']) : null,
        ]);

        $studentCounts = ['all' => count($states)];
        foreach (['needs_review', 'missing', 'no_letter', 'complete'] as $key) {
            $studentCounts[$key] = count(array_filter($states, fn ($s) => $s[$key]));
        }

        return response()->json([...$page->toArray(), 'summary' => $this->summary($facts), 'student_counts' => $studentCounts, 'synthetic' => SyntheticData::meta($request)], headers: ['Cache-Control' => 'no-store']);
    }

    /**
     * Everything the counts need about every student in scope, loaded once (seven queries, whatever the number
     * of students): enrollments, requirements, latest submission status, event attendance, endorsement letters.
     */
    private function facts(\Closure $scope): array
    {
        $enrollments = $scope()->pluck('program_term_id', 'student_enrollments.id');
        $requirements = ProgramTermRequirement::query()->whereIn('program_term_id', $enrollments->unique()->values())
            ->with('requirementType:id,code,name,kind,coordinator_provided')
            ->get(['id', 'program_term_id', 'requirement_type_id', 'is_required'])->groupBy('program_term_id');
        $latest = [];
        RequirementSubmission::query()->whereIn('student_enrollment_id', $scope()->select('student_enrollments.id'))->orderBy('revision')
            ->get(['student_enrollment_id', 'program_term_requirement_id', 'status', 'revision'])
            ->each(function ($s) use (&$latest) {
                $latest[$s->student_enrollment_id.':'.$s->program_term_requirement_id] = $s->status->value ?? $s->status;
            });
        // Every weekly report approved after a finished internship counts, when no separate file was sent.
        $weekly = $requirements->flatten()->where('requirementType.code', RequirementType::WEEKLY_REPORT);
        $reports = $weekly->isEmpty() ? [] : WeeklyReports::completedOn($enrollments->keys()->all());
        if ($weekly->isNotEmpty()) {
            foreach ($reports as $id => $date) {
                foreach ($weekly->where('program_term_id', $enrollments[$id]) as $requirement) {
                    $latest[$id.':'.$requirement->id] ??= 'approved';
                }
            }
        }
        $attended = [];
        EventAttendance::query()->whereIn('student_enrollment_id', $scope()->select('student_enrollments.id'))
            ->get(['student_enrollment_id', 'program_term_requirement_id', 'confirmed_at'])
            ->each(function ($a) use (&$attended) {
                $attended[$a->student_enrollment_id.':'.$a->program_term_requirement_id] = $a->confirmed_at !== null;
            });

        // Internships already completed (nothing pending or running).
        $finished = DB::table('placements')->whereIn('student_enrollment_id', $scope()->select('student_enrollments.id'))->groupBy('student_enrollment_id')
            ->havingRaw("sum(status in ('pending', 'approved', 'active')) = 0 and sum(status = 'completed') > 0")
            ->pluck('student_enrollment_id')->flip()->all();

        return [$enrollments, $requirements, $latest, $attended, Endorsements::receivedOn($enrollments->keys()->all()), $finished, $reports];
    }

    /**
     * For every student in scope, the one "Show" group they are in, so the groups add up to the total:
     * missing = one of the student's own requirements is not submitted or was returned (the student acts next);
     * needs review = nothing missing, something waiting for the coordinator's review; no_letter = every document
     * approved, only the endorsement letter (the coordinator's upload) is not there yet; complete = everything done.
     *
     * @return array<int, array{needs_review: bool, missing: bool, no_letter: bool, complete: bool}>
     */
    private function studentStates(array $facts): array
    {
        [$enrollments, $requirements, $latest, $attended, $endorsed, $finished] = $facts;
        $states = [];
        foreach ($enrollments as $id => $programTermId) {
            $cells = [];
            foreach ($requirements->get($programTermId, collect()) as $requirement) {
                $key = $id.':'.$requirement->id;
                $cells[] = match (true) {
                    (bool) $requirement->requirementType->coordinator_provided => isset($endorsed[$id]) ? 'done' : 'no_letter',
                    $requirement->requirementType->kind === 'event' => isset($attended[$key]) ? ($attended[$key] ? 'done' : 'review') : 'missing',
                    default => match ($latest[$key] ?? null) {
                        'approved' => 'done',
                        'rejected', null => 'missing',
                        default => 'review',
                    },
                };
            }
            // One group per student (the counts add up to "All"): the next step the student is waiting on.
            $stage = match (true) {
                in_array('missing', $cells, true) => 'missing',
                in_array('review', $cells, true) => 'needs_review',
                in_array('no_letter', $cells, true) => 'no_letter',
                // No requirement list was set for the term: a finished student has nothing left to submit.
                $cells !== [] || isset($finished[$id]) => 'complete',
                default => 'missing',
            };
            $states[$id] = ['needs_review' => $stage === 'needs_review', 'missing' => $stage === 'missing',
                'no_letter' => $stage === 'no_letter', 'complete' => $stage === 'complete'];
        }

        return $states;
    }

    /**
     * Required document compliance across every enrollment in scope (not only this page): latest revision per
     * requirement counts; approved = complete, submitted or under review = pending, rejected = returned, nothing
     * submitted = missing.
     */
    private function summary(array $facts): array
    {
        [$enrollments, $requirements, $latest, , $endorsed] = $facts;
        $counts = ['complete' => 0, 'pending' => 0, 'returned' => 0, 'missing' => 0];
        $letters = ['covered' => 0, 'total' => 0];
        $types = [];
        foreach ($enrollments as $enrollmentId => $programTermId) {
            foreach ($requirements->get($programTermId, collect()) as $requirement) {
                if (! $requirement->is_required || $requirement->requirementType->kind !== 'document') {
                    continue;
                }
                $name = $requirement->requirementType->name;
                $types[$name] ??= ['total' => 0, 'approved' => 0];
                $types[$name]['total']++;
                // The endorsement letter is the coordinator's upload: counted apart, not as a student document.
                if ($requirement->requirementType->coordinator_provided) {
                    $letters['total']++;
                    if (isset($endorsed[$enrollmentId])) {
                        $letters['covered']++;
                        $types[$name]['approved']++;
                    }

                    continue;
                }
                $status = $latest[$enrollmentId.':'.$requirement->id] ?? null;
                $bucket = match ($status) {
                    'approved' => 'complete',
                    'submitted', 'under_review', 'pending' => 'pending',
                    null => 'missing',
                    default => 'returned',
                };
                $counts[$bucket]++;
                if ($bucket === 'complete') {
                    $types[$name]['approved']++;
                }
            }
        }
        ksort($types);

        return [...$counts, 'total' => array_sum($counts), 'letters' => $letters, 'enrollments' => $enrollments->count(), 'types' => $types];
    }
}
