<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Services\RecommendationReview;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RecommendationReviewController extends Controller
{
    public function index(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        // Tabs, search and program apply to every recommendation, not one page; the tab counts cover them all.
        $filters = $request->validate(['status' => ['nullable', 'in:unreviewed,reviewed'], 'search' => ['nullable', 'string', 'max:100'], 'program' => ['nullable', 'string', 'max:20']]);
        $judged = fn ($query) => $query->select(DB::raw(1))->from('placement_judgments')->whereColumn('placement_judgments.recommendation_id', 'recommendations.id');
        $base = fn () => RecommendationReview::query($request->user())
            ->whereHas('studentEnrollment', fn ($e) => AcademicCalendar::scope($request, $e, 'program_term_id'))
            ->when(SyntheticData::excluded($request), fn ($q) => $q->whereHas('studentEnrollment', fn ($e) => $e->where('is_synthetic', false)))
            ->when($filters['program'] ?? null, fn ($q, $code) => $q->whereHas('studentEnrollment.programTerm.program', fn ($p) => $p->where('code', $code)))
            ->when(trim($filters['search'] ?? ''), fn ($q, $search) => $q->where(fn ($q) => $q
                ->whereHas('studentEnrollment.student.user', fn ($u) => $u->withTrashed()->where('name', 'like', "%{$search}%"))
                ->orWhere('snapshot->host_name', 'like', "%{$search}%")
                ->orWhere('snapshot->opportunity_title', 'like', "%{$search}%")));
        $counts = ['all' => $base()->count(), 'reviewed' => $base()->whereExists($judged)->count()];
        $counts['unreviewed'] = $counts['all'] - $counts['reviewed'];
        $records = $base()
            ->when(($filters['status'] ?? null) === 'reviewed', fn ($q) => $q->whereExists($judged))
            ->when(($filters['status'] ?? null) === 'unreviewed', fn ($q) => $q->whereNotExists($judged))
            ->with(['studentEnrollment.student.user', 'studentEnrollment.programTerm.program'])
            ->orderByDesc('generated_at')->orderByDesc('id')->paginate(30);
        $programs = RecommendationReview::query($request->user())->join('student_enrollments as e', 'e.id', '=', 'recommendations.student_enrollment_id')
            ->join('program_terms as t', 't.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 't.program_id')
            ->distinct()->orderBy('p.code')->pluck('p.code');
        $history = DB::table('placement_judgments')->whereIn('recommendation_id', $records->pluck('id'))
            ->orderByDesc('id')->get(['id', 'recommendation_id', 'judgment', 'reason', 'approved_at'])->groupBy('recommendation_id');
        $records->through(fn ($record) => [
            'id' => $record->id, 'student_name' => $record->studentEnrollment->student->user?->name ?? 'Archived student account',
            'program' => $record->studentEnrollment->programTerm->program->code,
            'host_name' => $record->snapshot['host_name'] ?? null,
            'opportunity_title' => $record->snapshot['opportunity_title'] ?? null,
            'similarity_score' => $record->similarity_score, 'rank' => $record->rank,
            'past_results' => $record->snapshot['past_results'] ?? null,
            'skills' => collect($record->snapshot['competencies'] ?? [])->map(fn ($skill) => ['name' => $skill['name'] ?? '', 'has' => ($skill['level'] ?? null) !== null])->values()->all(),
            'distance_km' => $record->distance_km,
            'available_slots' => $record->capacity_at_time,
            'moa_status' => $record->moa_status_at_time,
            'generation_id' => $record->generation_id,
            'generated_at' => $record->generated_at?->toIso8601String(),
            'explanation' => RecommendationReview::explanation($record),
            'history' => $history->get($record->id, collect())->values(),
        ]);

        return response()->json([...$records->toArray(), 'counts' => $counts, 'programs' => $programs], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request, int $recommendation)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $record = RecommendationReview::query($request->user())->findOrFail($recommendation);
        $id = RecommendationReview::record($request->user(), $record, $request->all());

        return response()->json(['data' => ['id' => $id]], 201);
    }
}
