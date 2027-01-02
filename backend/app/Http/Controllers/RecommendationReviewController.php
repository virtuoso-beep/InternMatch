<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\User;
use App\Services\OpportunityEligibility;
use App\Services\RecommendationReview;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class RecommendationReviewController extends Controller
{
    public function index(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        // Tabs, search and program apply to every recommendation, not one page; the tab counts cover them all.
        $filters = $request->validate(['status' => ['nullable', 'in:unreviewed,reviewed'], 'search' => ['nullable', 'string', 'max:100'], 'program' => ['nullable', 'string', 'max:20'], 'by_company' => ['nullable', 'boolean'],
            // The page lists every company first (overview), then asks for the students of the one that is open.
            'overview' => ['nullable', 'boolean'], 'opportunity_id' => ['nullable', 'integer'], 'program_term_id' => ['nullable', 'integer']]);
        $judged = fn ($query) => $query->select(DB::raw(1))->from('placement_judgments')->whereNull('placement_judgments.set_aside_at')
            ->join('recommendations as jr', 'jr.id', '=', 'placement_judgments.recommendation_id')
            ->whereColumn('jr.student_enrollment_id', 'recommendations.student_enrollment_id')->whereColumn('jr.opportunity_id', 'recommendations.opportunity_id');
        $base = fn () => RecommendationReview::query($request->user())
            ->whereHas('studentEnrollment', fn ($e) => AcademicCalendar::scope($request, $e, 'program_term_id'))
            ->whereHas('studentEnrollment', fn ($e) => $e->where('is_synthetic', SyntheticData::testView($request)))
            // In-campus training is required for all, never a choice: hidden even from lists made before it was marked.
            ->whereDoesntHave('opportunity.hostEstablishment', fn ($h) => $h->where('in_campus', true))
            // Lists are generated again when something changes: each company shows once, from the student's newest list.
            // A company that was already judged stays visible even when the newest list no longer has it.
            ->whereRaw('recommendations.id = (select max(r2.id) from recommendations as r2 where r2.student_enrollment_id = recommendations.student_enrollment_id and r2.opportunity_id = recommendations.opportunity_id)')
            ->where(fn ($q) => $q->whereExists($judged)
                ->orWhereRaw('recommendations.generation_id = coalesce((select g.generation_id from recommendation_generations as g where g.student_enrollment_id = recommendations.student_enrollment_id order by g.id desc limit 1), recommendations.generation_id)'))
            // Male-only or female-only companies are left out for students they do not accept.
            ->whereRaw(OpportunityEligibility::SAVED_SEX_FILTER)
            ->when($filters['program'] ?? null, fn ($q, $code) => $q->whereHas('studentEnrollment.programTerm.program', fn ($p) => $p->where('code', $code)))
            ->when($filters['opportunity_id'] ?? null, fn ($q, $id) => $q->where('recommendations.opportunity_id', $id))
            ->when($filters['program_term_id'] ?? null, fn ($q, $id) => $q->whereHas('studentEnrollment', fn ($e) => $e->where('program_term_id', $id)))
            ->when(trim($filters['search'] ?? ''), fn ($q, $search) => $q->where(fn ($q) => $q
                ->whereHas('studentEnrollment.student.user', fn ($u) => $u->withTrashed()->where('name', 'like', "%{$search}%"))
                ->orWhere('snapshot->host_name', 'like', "%{$search}%")
                ->orWhere('snapshot->opportunity_title', 'like', "%{$search}%")));
        $counts = ['all' => $base()->count(), 'reviewed' => $base()->whereExists($judged)->count()];
        $counts['unreviewed'] = $counts['all'] - $counts['reviewed'];
        $filtered = fn () => $base()
            ->when(($filters['status'] ?? null) === 'reviewed', fn ($q) => $q->whereExists($judged))
            ->when(($filters['status'] ?? null) === 'unreviewed', fn ($q) => $q->whereNotExists($judged))
            ->with(['studentEnrollment.student.user', 'studentEnrollment.programTerm.program', 'studentEnrollment.programTerm.academicTerm', 'studentEnrollment.student.studentCompetencies.competency', 'opportunity.competencies']);
        if ($request->boolean('overview')) {
            return response()->json(['companies' => $this->companies($filtered()->select('recommendations.id')), 'counts' => $counts,
                'programs' => $this->programs($request->user())], headers: ['Cache-Control' => 'no-store']);
        }
        // The page lists companies, each with the batch of students matched to it. A page holds whole companies, newest
        // semester first; inside a company, the students who have it nearest the top of their own list come first.
        $companies = null;
        if ($request->boolean('by_company')) {
            $companies = DB::table('recommendations as r')->join('student_enrollments as e', 'e.id', '=', 'r.student_enrollment_id')
                ->join('program_terms as t', 't.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 't.program_id')
                ->join('academic_terms as a', 'a.id', '=', 't.academic_term_id')->join('opportunities as o', 'o.id', '=', 'r.opportunity_id')
                ->join('host_establishments as h', 'h.id', '=', 'o.host_establishment_id')
                ->whereIn('r.id', $filtered()->select('recommendations.id'))
                ->groupBy('t.id', 'o.id', 'a.starts_on', 'p.code', 'h.name')
                ->orderByDesc('a.starts_on')->orderBy('p.code')->orderBy('h.name')->orderBy('t.id')->orderBy('o.id')
                ->select(['t.id as program_term_id', 'o.id as opportunity_id'])->paginate(6);
            $order = collect($companies->items())->map(fn ($c) => $c->program_term_id.'-'.$c->opportunity_id)->flip();
            $key = fn ($r) => $r->studentEnrollment->program_term_id.'-'.$r->opportunity_id;
            $records = $filtered()->whereIn('opportunity_id', collect($companies->items())->pluck('opportunity_id')->unique())
                ->orderBy('rank')->orderByDesc('similarity_score')->orderBy('id')->get()
                ->filter(fn ($r) => $order->has($key($r)))->sortBy(fn ($r) => $order[$key($r)])->values(); // stable: students stay in order
        } else {
            $records = $filtered()->orderByDesc('generated_at')->orderByDesc('id')->paginate(30);
        }
        // Where the student already is, so a list made after placement can be understood.
        $placed = DB::table('placements as pl')->join('host_establishments as h', 'h.id', '=', 'pl.host_establishment_id')
            ->whereIn('pl.student_enrollment_id', $records->pluck('student_enrollment_id')->unique())->whereIn('pl.status', ['approved', 'active', 'completed'])
            ->orderByRaw("pl.status = 'completed'")->orderByDesc('pl.starts_on')->orderByDesc('pl.id')
            ->get(['pl.student_enrollment_id', 'pl.status', 'h.name'])->unique('student_enrollment_id')->keyBy('student_enrollment_id');
        $programs = $this->programs($request->user());
        // Judgments follow the student and the company, so a list generated again still shows them.
        $history = DB::table('placement_judgments as j')->join('recommendations as r', 'r.id', '=', 'j.recommendation_id')->leftJoin('users as u', 'u.id', '=', 'j.coordinator_id')->whereNull('j.set_aside_at')
            ->whereIn('r.student_enrollment_id', $records->pluck('student_enrollment_id')->unique())
            ->orderByDesc('j.id')->get(['j.id', 'j.recommendation_id', 'j.judgment', 'j.reason', 'j.approved_at', 'u.name as by', 'r.student_enrollment_id', 'r.opportunity_id'])
            ->groupBy(fn ($j) => $j->student_enrollment_id.'-'.$j->opportunity_id)
            ->map(fn ($rows) => $rows->map(fn ($j) => ['id' => $j->id, 'recommendation_id' => $j->recommendation_id, 'judgment' => $j->judgment, 'reason' => $j->reason, 'approved_at' => $j->approved_at, 'by' => $j->by])->values());
        $trained = RecommendationReview::trainedPairs($records->pluck('student_enrollment_id')->unique());
        $rows = fn ($record) => [
            'id' => $record->id, 'student_name' => $record->studentEnrollment->student->user?->name ?? 'Archived student account',
            'student_enrollment_id' => $record->student_enrollment_id,
            'opportunity_id' => $record->opportunity_id,
            'batch' => $record->studentEnrollment->programTerm->program->code.' · '.AcademicCalendar::label($record->studentEnrollment->programTerm->academicTerm),
            'placed_at' => $placed->has($record->student_enrollment_id) ? ['host_name' => $placed[$record->student_enrollment_id]->name, 'status' => $placed[$record->student_enrollment_id]->status] : null,
            'program' => $record->studentEnrollment->programTerm->program->code,
            'host_name' => $record->snapshot['host_name'] ?? null,
            'opportunity_title' => $record->snapshot['opportunity_title'] ?? null,
            'similarity_score' => $record->similarity_score, 'rank' => $record->rank,
            'past_results' => $record->snapshot['past_results'] ?? null,
            'skills' => collect(RecommendationReview::competencies($record))->map(fn ($skill) => ['name' => $skill['name'] ?? '', 'has' => $skill['listed'] ?? ($skill['level'] ?? null) !== null])->values()->all(),
            'distance_km' => $record->distance_km,
            'available_slots' => $record->capacity_at_time,
            'moa_status' => $record->moa_status_at_time,
            'made_after_placement' => (bool) ($record->snapshot['made_after_placement'] ?? false),
            'generation_id' => $record->generation_id,
            'generated_at' => $record->generated_at?->toIso8601String(),
            'explanation' => RecommendationReview::explanation($record),
            // Only a suggestion: nothing is saved until the coordinator confirms it.
            'suggestion' => RecommendationReview::suggest($record, $trained->has($record->student_enrollment_id.'-'.$record->opportunity_id)),
            'history' => $history->get($record->student_enrollment_id.'-'.$record->opportunity_id, collect()),
        ];
        $page = $companies ? [...$companies->toArray(), 'data' => $records->map($rows)->all()] : $records->through($rows)->toArray();

        return response()->json([...$page, 'counts' => $counts, 'programs' => $programs], headers: ['Cache-Control' => 'no-store']);
    }

    /** Every company of the chosen recommendations, newest semester first, with how many students it has. */
    private function companies(Builder $ids): array
    {
        $rows = DB::table('recommendations as r')->join('student_enrollments as e', 'e.id', '=', 'r.student_enrollment_id')
            ->join('program_terms as t', 't.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 't.program_id')
            ->join('academic_terms as a', 'a.id', '=', 't.academic_term_id')->join('opportunities as o', 'o.id', '=', 'r.opportunity_id')
            ->join('host_establishments as h', 'h.id', '=', 'o.host_establishment_id')->whereIn('r.id', $ids)
            ->groupBy('t.id', 'a.id', 'o.id', 'a.starts_on', 'p.code', 'h.name', 'o.title')
            ->orderByDesc('a.starts_on')->orderBy('p.code')->orderBy('h.name')->orderBy('t.id')->orderBy('o.id')
            ->selectRaw('t.id as program_term_id, a.id as term_id, o.id as opportunity_id, p.code as program, h.name as host_name, o.title as opportunity_title, count(*) as students, sum(r.`rank` <= 3) as suggested, max(r.similarity_score) as best')->get();
        $terms = AcademicTerm::findMany($rows->pluck('term_id')->unique())->keyBy('id');

        return $rows->map(fn ($row) => ['program_term_id' => $row->program_term_id, 'opportunity_id' => $row->opportunity_id, 'host_name' => $row->host_name,
            'opportunity_title' => $row->opportunity_title, 'batch' => $row->program.' · '.AcademicCalendar::label($terms[$row->term_id]),
            'students' => (int) $row->students, 'suggested' => (int) $row->suggested, 'best' => round((float) $row->best, 4)])->all();
    }

    private function programs(User $user): Collection
    {
        return RecommendationReview::query($user)->join('student_enrollments as e', 'e.id', '=', 'recommendations.student_enrollment_id')
            ->join('program_terms as t', 't.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 't.program_id')
            ->distinct()->orderBy('p.code')->pluck('p.code');
    }

    /** The coordinator checked the students on one short page (up to 5, each set to its suggestion) and saves them. */
    public function confirm(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $data = $request->validate([
            // Never a whole batch at once: many at once were accepted without being read.
            'answers' => ['required', 'array', 'min:1', 'max:'.($request->boolean('suggestion_shown') ? 5 : 1)],
            'suggestion_shown' => ['sometimes', 'boolean'],
            'answers.*.id' => ['required', 'integer', 'distinct'],
            'answers.*.judgment' => ['required', 'in:suitable,unsuitable,uncertain'],
            'confirm' => ['accepted'],
        ]);

        return response()->json(['data' => ['saved' => RecommendationReview::confirmAnswers($request->user(), $data['answers'], (bool) ($data['suggestion_shown'] ?? false))]], 201);
    }

    public function store(Request $request, int $recommendation)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $record = RecommendationReview::query($request->user())->findOrFail($recommendation);
        $id = RecommendationReview::record($request->user(), $record, $request->all());

        return response()->json(['data' => ['id' => $id]], 201);
    }
}
