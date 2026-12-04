<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\MonitoringVisit;
use App\Services\Audit;
use App\Services\PlacementAccess;
use App\Support\SyntheticData;
use Illuminate\Http\Request;

/** Weekly meetings and company visits the coordinator records for each intern (questionnaire H-8). */
class MonitoringVisitController extends Controller
{
    public function index(Request $request, int $placement)
    {
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        abort_if($request->user()->role === Role::Student, 403);
        $visits = SyntheticData::hide($request, MonitoringVisit::query()->where('placement_id', $record->id))
            ->with('recorder:id,name')->orderByDesc('held_on')->orderByDesc('id')->get();

        return response()->json(['data' => $visits->map(fn (MonitoringVisit $v) => [
            'id' => $v->id, 'kind' => $v->kind, 'held_on' => $v->held_on->toDateString(), 'mode' => $v->mode, 'notes' => $v->notes,
            'recorded_by' => $v->recorder?->name, 'can_delete' => $v->recorded_by === $request->user()->id,
        ])], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request, int $placement)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        $data = $request->validate([
            'kind' => 'required|in:visit,meeting',
            'held_on' => 'required|date|before_or_equal:'.now(config('internmatch.timezone', 'Asia/Manila'))->toDateString(),
            'mode' => 'nullable|in:in_person,online',
            'notes' => 'nullable|string|max:5000',
        ]);
        $visit = MonitoringVisit::create($data + ['placement_id' => $record->id, 'recorded_by' => $request->user()->id,
            'is_synthetic' => SyntheticData::savingAsTest() || (bool) $record->is_synthetic]);
        Audit::record($request->user(), 'monitoring.'.$data['kind'].'_recorded', $visit, ['placement_id' => $record->id, 'held_on' => $data['held_on']]);

        return response()->json(['id' => $visit->id], 201);
    }

    public function destroy(Request $request, int $visit)
    {
        $item = MonitoringVisit::findOrFail($visit);
        PlacementAccess::query($request->user())->findOrFail($item->placement_id);
        abort_unless($item->recorded_by === $request->user()->id, 403, 'Only the person who recorded this entry can remove it.');
        Audit::record($request->user(), 'monitoring.'.$item->kind.'_removed', $item, ['held_on' => $item->held_on->toDateString()]);
        $item->delete();

        return response()->noContent();
    }
}
