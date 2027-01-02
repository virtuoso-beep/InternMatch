<?php

namespace App\Http\Controllers;

use App\Enums\EnrollmentStatus;
use App\Enums\Role;
use App\Models\EvaluationRubric;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Recommendation;
use App\Models\StudentEnrollment;
use App\Services\AccountActivation;
use App\Services\EarlierHours;
use App\Services\Endorsements;
use App\Services\GenerateRecommendations;
use App\Services\Haversine;
use App\Services\OpportunityEligibility;
use App\Services\PlacementReadiness;
use App\Services\ProgramFeatures;
use App\Services\RecommendationFreshness;
use App\Services\StudentAccess;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class StudentPortalController extends Controller
{
    public function studentHistory(Request $request, int $enrollment)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $record = StudentAccess::enrollments($request->user())->with(['student.user' => fn ($q) => $q->withTrashed()->with('profile')])->findOrFail($enrollment);
        $history = StudentAccess::enrollments($request->user())->where('student_id', $record->student_id)
            ->with(['programTerm.program', 'programTerm.academicTerm', 'placements.hostEstablishment', 'placements.opportunity'])
            ->orderByDesc('enrolled_on')->get();

        // Everything a coordinator asks about a student, per semester: the requirements and where each stands,
        // the endorsement letter, each placement's supervisor, hours, evaluations and why it ended early, and
        // whether the student was moved to another term or is not continuing.
        $labels = fn ($id) => ($e = StudentEnrollment::with('programTerm.academicTerm')->find($id)) && $e->programTerm?->academicTerm ? AcademicCalendar::label($e->programTerm->academicTerm) : null;
        // Hours so far at the end of each semester, and how many of them came from earlier semesters.
        $total = PlacementReadiness::certifiedMinutes($history->modelKeys());
        $before = EarlierHours::minutesForMany($history->modelKeys());
        foreach ($history as $enrollment) {
            $enrollment->setAttribute('hours_total', round(($total[$enrollment->id] ?? 0) / 60, 2));
            $enrollment->setAttribute('hours_before', round(($before[$enrollment->id] ?? 0) / 60, 2));
            $term = $enrollment->programTerm->academicTerm;
            $enrollment->setAttribute('term_label', $term ? AcademicCalendar::label($term, true) : null);
            $latest = DB::table('requirement_submissions')->where('student_enrollment_id', $enrollment->id)->orderBy('revision')->get(['program_term_requirement_id', 'status'])
                ->keyBy('program_term_requirement_id');
            $letter = Endorsements::covering($enrollment->id);
            $letterWaiting = ! $letter && isset(Endorsements::waitingOn([$enrollment->id])[$enrollment->id]);
            $enrollment->setAttribute('requirements', DB::table('program_term_requirements as r')->join('requirement_types as t', 't.id', '=', 'r.requirement_type_id')
                ->where('r.program_term_id', $enrollment->program_term_id)->orderBy('t.name')->get(['r.id', 't.name', 't.coordinator_provided', 'r.is_required'])
                ->map(fn ($r) => ['name' => $r->name, 'required' => (bool) $r->is_required, 'status' => $r->coordinator_provided
                    ? ($letter ? 'approved' : ($letterWaiting ? 'waiting_dean' : 'missing'))
                    : match ($latest->get($r->id)?->status) {
                        'approved' => 'approved', 'rejected' => 'returned', null => 'missing', default => 'review'
                    }])->values());
            $enrollment->setAttribute('endorsement', $letter ? ['received_on' => $letter->received_on?->toDateString(), 'company' => $letter->hostEstablishment?->name] : null);
            $enrollment->setAttribute('moved_to_term', $enrollment->moved_to_enrollment_id ? $labels($enrollment->moved_to_enrollment_id) : null);
            $enrollment->setAttribute('moved_from_term', $enrollment->moved_from_enrollment_id ? $labels($enrollment->moved_from_enrollment_id) : null);
            // Health checks this program requires before deployment: only Cleared or Pending is kept.
            $features = ProgramFeatures::for($enrollment->programTerm);
            $enrollment->setAttribute('clearance_list', collect($features['clearances'])->map(fn ($kind) => ['kind' => $kind, 'label' => ProgramFeatures::CLEARANCES[$kind],
                'status' => $enrollment->clearances[$kind]['status'] ?? 'pending', 'by' => $enrollment->clearances[$kind]['by'] ?? null, 'at' => $enrollment->clearances[$kind]['at'] ?? null])->values());
            $enrollment->setAttribute('rotation_areas', $features['rotation_areas']);
            foreach ($enrollment->placements as $placement) {
                $minutes = $placement->certified_minutes ?? (int) DB::table('time_logs')->where('placement_id', $placement->id)->where('status', 'verified')->sum('credited_minutes');
                $evaluations = DB::table('evaluations')->where('placement_id', $placement->id)->where('status', 'submitted')->pluck('period');
                $placement->setAttribute('hours_done', round($minutes / 60, 2));
                $placement->setAttribute('supervisor_name', DB::table('users')->where('id', $placement->supervisor_id)->value('name'));
                $placement->setAttribute('supervisor_evaluated', $evaluations->contains(fn ($p) => ! EvaluationRubric::isHtePeriod($p)));
                $placement->setAttribute('intern_evaluated', $evaluations->contains(EvaluationRubric::HTE_PERIOD));
            }
        }
        $student = $record->student;
        $student->setAttribute('skills', DB::table('student_competencies as sc')->join('competencies as c', 'c.id', '=', 'sc.competency_id')
            ->where('sc.student_id', $student->id)->orderBy('c.name')->pluck('c.name'));

        return response()->json(['student' => $student, 'enrollments' => $history], headers: ['Cache-Control' => 'no-store']);
    }

    public function generate(Request $request, int $enrollment, GenerateRecommendations $matching)
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator], true), 403);
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        abort_unless($student->status === EnrollmentStatus::Enrolled, 422, 'This enrollment is closed.');

        return response()->json(['data' => $matching->generate($request->user(), $student)]);
    }

    /**
     * Coordinator: generate recommendations for up to 25 students in one request (the batch runs a few requests
     * instead of one throttled request per student). Each student is checked and generated exactly as with
     * "Generate"; one failure never stops the others. Returns the top match before and after, per student.
     */
    public function generateMany(Request $request, GenerateRecommendations $matching)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $ids = $request->validate(['enrollment_ids' => ['required', 'array', 'min:1', 'max:25'], 'enrollment_ids.*' => ['integer', 'distinct']])['enrollment_ids'];
        $students = StudentAccess::enrollments($request->user())->with(['student.user' => fn ($q) => $q->withTrashed(), 'currentPlacement'])->whereIn('student_enrollments.id', $ids)->get()->keyBy('id');
        $top = function (int $id): ?array {
            $generation = DB::table('recommendation_generations')->where('student_enrollment_id', $id)->orderByDesc('id')->value('generation_id');
            $best = $generation ? Recommendation::where('student_enrollment_id', $id)->where('generation_id', $generation)->orderBy('rank')->first() : null;

            return $best ? ['host' => $best->snapshot['host_name'] ?? null, 'similarity' => (float) $best->similarity_score, 'distance' => $best->distance_km === null ? null : (float) $best->distance_km] : null;
        };
        $results = [];
        foreach ($ids as $id) {
            $student = $students->get($id);
            if (! $student) {
                $results[] = ['enrollment_id' => $id, 'student' => 'Unknown student', 'status' => 'Failed', 'reason' => 'This student is not in your programs.'];

                continue;
            }
            $row = ['enrollment_id' => $id, 'student' => $student->student->user?->name ?? 'Archived student account', 'synthetic' => (bool) $student->is_synthetic];
            if ($student->status !== EnrollmentStatus::Enrolled || $student->currentPlacement) {
                $results[] = $row + ['status' => 'Skipped', 'reason' => 'Existing placement or closed enrollment protected.'];

                continue;
            }
            $before = $top($id);
            try {
                $matching->generate($request->user(), $student);
                $after = $top($id);
                $results[] = $row + ['previous' => $before, 'current' => $after,
                    'status' => $before == $after ? 'Unchanged' : 'Updated',
                    'reason' => $after ? 'Compared the top match with the previous generation.' : 'No eligible matches returned.'];
            } catch (HttpExceptionInterface $e) {
                $results[] = $row + ['previous' => $before, 'status' => 'Failed', 'reason' => $e->getMessage() ?: 'Generation failed.'];
            }
        }

        return response()->json(['data' => $results]);
    }

    public function recommendations(Request $request, int $enrollment)
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator, Role::Admin], true), 403);
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $query = Recommendation::query()->where('student_enrollment_id', $student->id);
        $generation = DB::table('recommendation_generations')->where('student_enrollment_id', $student->id)->orderByDesc('id')->value('generation_id')
            ?? (clone $query)->orderByDesc('generated_at')->orderByDesc('id')->value('generation_id');

        // Read only stored generation facts, never join today's capacity/MOA into an old explanation.
        // In-campus training is required for all, never a choice: hidden even from lists made before it was marked.
        $rows = $generation ? $query->where('generation_id', $generation)
            ->whereDoesntHave('opportunity.hostEstablishment', fn ($h) => $h->where('in_campus', true))
            ->whereRaw(OpportunityEligibility::SAVED_SEX_FILTER)
            ->orderBy('rank')->get() : collect();
        $student->loadMissing('programTerm.academicTerm', 'programTerm.program');

        return response()->json(['data' => $rows,
            // Whether to generate again (skills or internships changed), and why an empty list is empty.
            'freshness' => RecommendationFreshness::forEnrollments(new EloquentCollection([$student]))[$student->id],
            'why_empty' => $rows->isEmpty() ? RecommendationFreshness::whyEmpty($student, app(OpportunityEligibility::class)) : [],
        ], headers: ['Cache-Control' => 'no-store']);
    }

    public function enrollments(Request $request)
    {
        abort_if($request->user()->role === Role::Dean, 403, 'Program chairs and deans access approved reports.');

        $rows = AcademicCalendar::scope($request, SyntheticData::hide($request, StudentAccess::enrollments($request->user()), 'student_enrollments.is_synthetic'))
            ->with(['student.user' => fn ($q) => $q->withTrashed()->select('id', 'name', 'email', 'status'), 'programTerm.program', 'programTerm.academicTerm', 'currentPlacement.hostEstablishment', 'currentPlacement.opportunity'])
            ->orderByDesc('enrolled_on')->get();
        // A completed or unfinished placement is not "current", but the student is not "not placed" either.
        $finished = Placement::query()->whereIn('student_enrollment_id', $rows->modelKeys())->whereIn('status', ['completed', 'incomplete'])
            ->with('hostEstablishment:id,name')->orderBy('id')->get(['id', 'student_enrollment_id', 'status', 'host_establishment_id'])->keyBy('student_enrollment_id');
        $rows->each(fn ($row) => $row->setAttribute('finished_placement', ($p = $finished->get($row->id))
            ? ['status' => $p->status->value, 'host_establishment' => ['name' => $p->hostEstablishment?->name]] : null));
        $this->explainStatus($rows, $finished);
        if (in_array($request->user()->role, [Role::Coordinator, Role::Admin], true)) {
            // Spec §17A-B: coordinators see each account's activation state and can (re-)send the link.
            $states = AccountActivation::statusFor($rows->pluck('student.user.id')->filter()->unique()->values()->all());
            $rows->each(fn ($row) => $row->student?->user?->setAttribute('activation', $states[$row->student->user->id] ?? null));
        }

        return response()->json(['data' => $rows], headers: ['Cache-Control' => 'no-store']);
    }

    /**
     * A short reason under the status in Student profiles: for a student never placed, where their documents stand
     * (the usual reason); for an unfinished internship, the hours reached. Three queries for the whole list.
     */
    private function explainStatus(EloquentCollection $rows, $finished): void
    {
        $unplaced = $rows->filter(fn ($row) => ! $row->currentPlacement && ! $finished->has($row->id));
        $documents = DB::table('program_term_requirements as r')->join('requirement_types as t', 't.id', '=', 'r.requirement_type_id')
            ->whereIn('r.program_term_id', $unplaced->pluck('program_term_id')->unique()->values())
            ->where('r.is_required', true)->where('t.coordinator_provided', false)
            ->get(['r.id', 'r.program_term_id'])->groupBy('program_term_id');
        $latest = [];
        DB::table('requirement_submissions')->whereIn('student_enrollment_id', $unplaced->modelKeys())->orderBy('revision')
            ->get(['student_enrollment_id', 'program_term_requirement_id', 'status'])
            ->each(function ($s) use (&$latest) {
                $latest[$s->student_enrollment_id][$s->program_term_requirement_id] = $s->status;
            });
        // Students whose internship ended before the required hours: all their certified hours so far.
        $owing = DB::table('placements')->whereIn('student_enrollment_id', $finished->filter(fn ($p) => $p->status->value === 'incomplete')->pluck('student_enrollment_id'))
            ->whereIn('status', ['completed', 'incomplete'])->groupBy('student_enrollment_id')
            ->selectRaw('student_enrollment_id, SUM(certified_minutes) as minutes, MAX(CASE WHEN status = "completed" THEN 1 ELSE 0 END) as done, MAX(id) as last_id')
            ->get()->keyBy('student_enrollment_id');
        foreach (EarlierHours::minutesForMany($owing->keys()->all()) as $id => $minutes) {
            $owing[$id]->minutes += $minutes;
        }
        $hoursText = fn (int $minutes) => rtrim(rtrim(number_format($minutes / 60, 2, '.', ''), '0'), '.');
        foreach ($rows as $row) {
            $required = (int) ($row->programTerm->program->required_ojt_hours ?? 0);
            if (($o = $owing->get($row->id)) && ! $o->done) {
                $left = max(0, $required * 60 - (int) $o->minutes);
                if ($row->currentPlacement) {
                    $row->setAttribute('status_note', 'Extension: finishing the remaining '.$hoursText($left).' hours ('.$hoursText((int) $o->minutes)." of {$required} done).");
                } elseif ($row->term_outcome === null && $left > 0) {
                    // Advice: extend the internship so the student can finish; they stay in the current lists meanwhile.
                    $row->setAttribute('status_note', 'Needs extension: '.$hoursText((int) $o->minutes)." of {$required} hours done, ".$hoursText($left).' hours left.');
                    $row->setAttribute('needs_extension', true);
                    $row->setAttribute('extend_placement_id', (int) DB::table('placements')->where('student_enrollment_id', $row->id)->where('status', 'incomplete')->max('id'));
                    $row->setAttribute('hours_left', round($left / 60, 2));
                } else {
                    $row->setAttribute('status_note', 'Stopped at '.$hoursText((int) $o->minutes)." of {$required} hours");
                }

                continue;
            }
            if (! $unplaced->contains('id', $row->id) || ($row->status->value ?? $row->status) === 'withdrawn') {
                continue;
            }
            $needed = $documents->get($row->program_term_id, collect());
            $state = ['approved' => 0, 'review' => 0, 'returned' => 0, 'missing' => 0];
            foreach ($needed as $requirement) {
                $state[match ($latest[$row->id][$requirement->id] ?? null) {
                    'approved' => 'approved', 'rejected' => 'returned', null => 'missing', default => 'review',
                }]++;
            }
            $total = $needed->count();
            $parts = array_filter([
                $state['review'] ? $state['review'].' waiting for review' : null,
                $state['returned'] ? $state['returned'].' returned to the student' : null,
                $state['missing'] ? $state['missing'].' not submitted' : null,
            ]);
            $complete = $total === 0 || $state['approved'] === $total;
            $row->setAttribute('requirements_incomplete', ! $complete);
            $row->setAttribute('status_note', $complete
                ? 'Documents complete, no company assigned'
                : "Documents not complete: {$state['approved']} of {$total} approved".($parts ? ', '.implode(', ', $parts) : ''));
        }
        $this->explainTermMoves($rows);
    }

    /**
     * Student profiles → History: "Moved to <term>" on the old record, "Moved from <term>" (waiting for endorsement)
     * on the new one, the coordinator's reason for "Not continuing", and whether the record can still be moved.
     */
    private function explainTermMoves(EloquentCollection $rows): void
    {
        $linked = StudentEnrollment::query()->with('programTerm.academicTerm')
            ->whereKey($rows->pluck('moved_to_enrollment_id')->merge($rows->pluck('moved_from_enrollment_id'))->filter()->unique()->values())->get()->keyBy('id');
        $termOf = fn ($id) => ($e = $linked->get($id)) && $e->programTerm?->academicTerm ? AcademicCalendar::label($e->programTerm->academicTerm) : null;
        foreach ($rows as $row) {
            $term = $row->programTerm?->academicTerm;
            $row->setAttribute('term_label', $term ? AcademicCalendar::label($term) : null);
            $row->setAttribute('term_ended', $term ? ! $term->is_active : false);
            $row->setAttribute('moved_to_term', $row->moved_to_enrollment_id ? $termOf($row->moved_to_enrollment_id) : null);
            $row->setAttribute('moved_from_term', $row->moved_from_enrollment_id ? $termOf($row->moved_from_enrollment_id) : null);
            if ($row->moved_from_enrollment_id && ! $row->currentPlacement && ! $row->getAttribute('finished_placement') && $row->term_outcome === null) {
                $row->setAttribute('status_note', 'Waiting for endorsement (moved from '.$row->getAttribute('moved_from_term').'). '.($row->getAttribute('status_note') ?? ''));
            }
            // The History buttons show only where the server would accept them.
            $row->setAttribute('can_move', $term && ! $term->is_active && $row->term_outcome === null && ($row->status->value ?? $row->status) === 'enrolled'
                && ! $row->currentPlacement && ! $row->getAttribute('finished_placement'));
        }
    }

    public function opportunities(Request $request, int $enrollment, OpportunityEligibility $eligibility)
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator, Role::Admin], true), 403);
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $result = [];
        $profile = $student->student->user->profile;
        $candidates = Opportunity::query()->where('academic_term_id', $student->programTerm->academic_term_id)
            ->where('status', 'published')->whereHas('programs', fn ($query) => $query->whereKey($student->programTerm->program_id))
            ->with('hostEstablishment')->orderBy('title')->get();
        foreach ($candidates as $opportunity) {
            if ($facts = $eligibility->inspect($student, $opportunity)) {
                $host = $opportunity->hostEstablishment;
                $distance = null;
                if ($profile?->latitude !== null && $profile?->longitude !== null && $host->latitude !== null && $host->longitude !== null) {
                    $distance = Haversine::kilometers((float) $profile->latitude, (float) $profile->longitude, (float) $host->latitude, (float) $host->longitude);
                }
                $result[] = ['id' => $opportunity->id, 'title' => $opportunity->title,
                    'description' => $opportunity->description, 'tasks' => $opportunity->tasks,
                    'host_name' => $opportunity->hostEstablishment->name, 'city' => $opportunity->hostEstablishment->city,
                    'starts_on' => $opportunity->starts_on?->toDateString(), 'ends_on' => $opportunity->ends_on?->toDateString(),
                    'work_days' => $opportunity->work_days, 'daily_start' => $opportunity->daily_start, 'daily_end' => $opportunity->daily_end,
                    'eligibility' => $facts, 'distance_km' => $distance, 'distance_kind' => 'straight_line'];
            }
        }

        // In-campus training every student of the program must attend: shown as required, never as a choice.
        $required = $candidates->filter(fn ($o) => $o->hostEstablishment->in_campus && $o->hostEstablishment->archived_at === null
            && $o->hostEstablishment->is_active)
            ->map(fn ($o) => ['id' => $o->id, 'title' => $o->title, 'host_name' => $o->hostEstablishment->name,
                'city' => $o->hostEstablishment->city, 'description' => $o->description])->values();

        return response()->json(['data' => $result, 'required' => $required], headers: ['Cache-Control' => 'no-store']);
    }
}
