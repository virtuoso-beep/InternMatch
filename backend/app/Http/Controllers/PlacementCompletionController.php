<?php

namespace App\Http\Controllers;

use App\Services\PlacementCompletion;
use Illuminate\Http\Request;

class PlacementCompletionController extends Controller
{
    public function start(Request $request, int $placement)
    {
        return response()->json(['data' => PlacementCompletion::start($request->user(), $placement)]);
    }

    public function certifyHours(Request $request, int $placement)
    {
        return response()->json(['data' => PlacementCompletion::certifyHours($request->user(), $placement)]);
    }

    /** Certify the hours and end the deployment together (Internship Progress: Complete ready students). */
    public function finish(Request $request, int $placement)
    {
        return response()->json(['data' => PlacementCompletion::finish($request->user(), $placement)]);
    }

    public function endIncomplete(Request $request, int $placement)
    {
        $data = $request->validate(['reason' => ['required', 'string', 'min:5', 'max:1000']]);

        return response()->json(['data' => PlacementCompletion::endIncomplete($request->user(), $placement, $data['reason'])]);
    }

    /** Continue an internship that ended before the required hours (Student profiles: Extend internship). */
    public function extend(Request $request, int $placement)
    {
        $data = $request->validate(['ends_on' => ['required', 'date_format:Y-m-d'], 'note' => ['nullable', 'string', 'max:1000']]);

        return response()->json(['data' => PlacementCompletion::extend($request->user(), $placement, $data['ends_on'], $data['note'] ?? null)]);
    }

    public function end(Request $request, int $placement)
    {
        return response()->json(['data' => PlacementCompletion::end($request->user(), $placement)]);
    }
}
