<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Enums\Role;
use App\Services\RecommendationLearning;
use App\Support\SyntheticData;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * "Recommendation learning" (spec §9).
 * - Administrators: live label counts, how recommendations are ranked, run history, technical details, and
 *   the "Update recommendations" action.
 * - Coordinators: how recommendations are ranked and the live label counts for their own programs, read only.
 */
class RecommendationLearningController extends Controller
{
    public function show(Request $request, RecommendationLearning $learning): JsonResponse
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Admin, Role::Coordinator], true), 403);
        // A coordinator of station rotation programs only (BSCRIM): the separate model of those programs.
        $codes = $user->role === Role::Coordinator ? $user->programs()->pluck('code') : collect();
        $rotation = $codes->isNotEmpty() && $codes->every(fn ($code) => RecommendationLearning::isRotation($code));
        $status = $learning->status(SyntheticData::testView($request), $rotation);
        $ranking = ['mode' => $status['active'] ? 'learned' : 'similarity', 'test_mode' => $status['active'] && $status['test_model'],
            'label_source' => $rotation ? 'judgments' : ($status['card']['label_source'] ?? RecommendationLearning::labelSource())];

        if ($user->role === Role::Coordinator) {
            // Real students are never ranked by a practice model, so in real data the page says what really orders them.
            if ($ranking['test_mode'] && ! SyntheticData::testView($request)) {
                $ranking = ['mode' => 'similarity', 'test_mode' => false, 'label_source' => RecommendationLearning::labelSource()];
            }
            $programIds = $user->programs()->pluck('programs.id')->all();

            return response()->json(['role' => 'coordinator', 'ranking' => $ranking,
                'counts' => $learning->counts($programIds)], headers: ['Cache-Control' => 'no-store']);
        }
        abort_unless($user->hasPermission(Permission::ManageSystem), 403);
        $runs = DB::table('ranker_runs')->orderByDesc('id')->limit(20)->get();
        $card = $status['card'];
        $training = collect($learning->trainingRows());

        return response()->json([
            'role' => 'admin',
            'ranking' => $ranking,
            'counts' => $learning->counts(),
            'training' => ['source' => RecommendationLearning::labelSource(), 'suitable' => $training->where('label', 1)->count(), 'not_suitable' => $training->where('label', 0)->count()],
            'test_mode_available' => RecommendationLearning::testModeAllowed(),
            'last_run' => ($last = $runs->firstWhere('program_group', 'main')) ? $this->run($last, true) : null,
            'history' => $runs->map(fn ($run) => $this->run($run))->values(),
            'technical' => [
                'status' => $status['active'] ? 'Logistic Regression model active' : 'Similarity fallback (no model in use)',
                'reason' => $status['reason'],
                'model' => $card,
                'fallback' => $learning->fallbackEvaluation($training->all()),
            ],
        ], headers: ['Cache-Control' => 'no-store']);
    }

    /** "AI Matching Model" page: status, results and curve of the model that orders the recommendations. Read only. */
    public function model(Request $request, RecommendationLearning $learning): JsonResponse
    {
        abort_unless(in_array($request->user()->role, [Role::Admin, Role::Coordinator], true), 403);

        // A coordinator sees only the results of the program they handle; an administrator sees all of them together.
        $program = $request->user()->role === Role::Coordinator ? (string) $request->user()->programs()->orderBy('programs.id')->value('code') : null;

        return response()->json($learning->modelPage(SyntheticData::testView($request), $program), headers: ['Cache-Control' => 'no-store']);
    }

    public function update(Request $request, RecommendationLearning $learning): JsonResponse
    {
        abort_unless($request->user()->role === Role::Admin && $request->user()->hasPermission(Permission::ManageSystem), 403);
        $data = $request->validate(['test_data' => ['sometimes', 'boolean']]);
        $run = $learning->run($request->user(), 'admin', (bool) ($data['test_data'] ?? false));

        return response()->json(['data' => $this->run($run, true)]);
    }

    private function run(object $run, bool $details = false): array
    {
        $row = ['id' => $run->id, 'started_at' => Carbon::parse($run->started_at)->toIso8601String(), 'result' => $run->result, 'used_test_data' => (bool) $run->used_test_data, 'label_source' => $run->label_source, 'program_group' => $run->program_group,
            'suitable' => (int) $run->suitable, 'not_suitable' => (int) $run->not_suitable];

        return $details ? $row + ['reason' => $run->reason, 'uncertain' => (int) $run->uncertain, 'students' => (int) $run->students,
            'metrics' => $run->metrics ? json_decode($run->metrics, true) : null, 'fallback' => $run->fallback ? json_decode($run->fallback, true) : null,
            'model_trained_at' => $run->model_trained_at] : $row;
    }
}
