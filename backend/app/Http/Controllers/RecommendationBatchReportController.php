<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\Program;
use App\Models\Recommendation;
use App\Services\Audit;
use App\Services\StudentAccess;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RecommendationBatchReportController extends Controller
{
    public function index(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        // Batches that include synthetic students are hidden unless "Include synthetic data" is on.
        $rows = DB::table('recommendation_batch_reports')->whereIn('program_id', $request->user()->programs()->select('programs.id'))
            ->when(SyntheticData::excluded($request), fn ($q) => $q->where('contains_synthetic', false))->orderByDesc('id')->paginate(20);
        $decoded = collect($rows->items())->map(fn ($row) => json_decode($row->results, true) ?: []);
        $synthetic = DB::table('student_enrollments')->where('is_synthetic', true)->whereIn('id', $decoded->flatten(1)->pluck('enrollment_id')->filter()->unique())->pluck('id')->flip();
        $hideTest = SyntheticData::excluded($request);
        $rows->through(function ($row) use ($synthetic, $hideTest) {
            $row->contains_synthetic = (bool) $row->contains_synthetic;
            $row->results = array_map(fn ($r) => $r + ['synthetic' => isset($r['enrollment_id']) && $synthetic->has($r['enrollment_id'])], json_decode($row->results, true) ?: []);
            // Students marked as test data after the report was made are left out too.
            if ($hideTest) {
                $row->results = array_values(array_filter($row->results, fn ($r) => ! $r['synthetic']));
            }

            return $row;
        });

        return response()->json([...$rows->toArray(), 'synthetic' => SyntheticData::meta($request)], headers: ['Cache-Control' => 'no-store']);
    }

    /** Coordinator: delete a saved run report of their own program for good. Recommendations themselves stay. */
    public function destroy(Request $request, int $report)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $row = DB::table('recommendation_batch_reports')->whereIn('program_id', $request->user()->programs()->select('programs.id'))->where('id', $report)->first();
        abort_unless($row, 404, 'This run report was not found, or it is not one of your programs.');
        DB::transaction(function () use ($request, $row) {
            DB::table('recommendation_batch_reports')->where('id', $row->id)->delete();
            Audit::record($request->user(), 'recommendation_batch.deleted', Program::findOrFail($row->program_id), ['report_id' => $row->id, 'students' => count(json_decode($row->results, true) ?: [])], $row->program_id);
        });

        return response()->noContent();
    }

    public function store(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $data = $request->validate(['program' => 'required|string', 'results' => 'required|array|min:1|max:1000', 'results.*.enrollment_id' => 'required|integer|distinct', 'results.*.status' => 'required|in:Updated,Unchanged,Skipped,Failed', 'results.*.reason' => 'required|string|max:2000', 'results.*.before_id' => 'nullable|integer', 'results.*.after_id' => 'nullable|integer']);
        $program = $request->user()->programs()->where('code', $data['program'])->firstOrFail();
        $results = [];
        $containsSynthetic = false;
        foreach ($data['results'] as $item) {
            $enrollment = StudentAccess::enrollments($request->user())->whereHas('programTerm', fn ($q) => $q->where('program_id', $program->id))->findOrFail($item['enrollment_id']);
            $containsSynthetic = $containsSynthetic || (bool) $enrollment->is_synthetic;
            $describe = function ($id) use ($enrollment) {
                if (! $id) {
                    return null;
                }
                $match = Recommendation::where('student_enrollment_id', $enrollment->id)->findOrFail($id);

                return ['host' => $match->snapshot['host_name'] ?? null, 'similarity' => $match->similarity_score, 'distance' => $match->distance_km];
            };
            $results[] = ['previous' => $describe($item['before_id'] ?? null), 'current' => $describe($item['after_id'] ?? null), 'enrollment_id' => $enrollment->id, 'student' => $enrollment->student->user?->name ?? 'Archived student account', 'status' => $item['status'], 'reason' => $item['reason']];
        }
        $id = DB::table('recommendation_batch_reports')->insertGetId(['user_id' => $request->user()->id, 'program_id' => $program->id, 'results' => json_encode($results), 'contains_synthetic' => $containsSynthetic, 'created_at' => now()]);

        return response()->json(['id' => $id, 'contains_synthetic' => $containsSynthetic], 201);
    }
}
