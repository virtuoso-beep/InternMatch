<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Enums\PlacementStatus;
use App\Enums\Role;
use App\Jobs\RefreshSemanticEmbedding;
use App\Models\ProgramTerm;
use App\Services\Audit;
use App\Services\PlacementAccess;
use App\Services\ProgramFeatures;
use App\Services\StudentAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Features shared by every program, each switched on per program:
 * report schedule, health clearances before deployment, rotation areas,
 * and the student's certificates.
 */
class ProgramFeatureController extends Controller
{
    /** Monitoring settings → Program features (coordinators of the program, admins). */
    public function update(Request $request, ProgramTerm $programTerm)
    {
        $user = $request->user();
        abort_unless(($user->role === Role::Admin && $user->hasPermission(Permission::ManageAcademicRecords))
            || ($user->role === Role::Coordinator && $user->programs()->where('programs.id', $programTerm->program_id)->exists()), 403);
        $data = $request->validate([
            'report_every_weeks' => ['required', 'integer', Rule::in([1, 2])],
            'clearances' => ['present', 'array'], 'clearances.*' => ['string', 'distinct', Rule::in(array_keys(ProgramFeatures::CLEARANCES))],
            'rotation_areas' => ['present', 'array', 'max:10'], 'rotation_areas.*' => ['string', 'min:2', 'max:80', 'distinct'],
        ]);
        $data['rotation_areas'] = array_values(array_map('trim', $data['rotation_areas']));
        DB::transaction(function () use ($user, $programTerm, $data) {
            // Keep the other stored settings (Hours and duty) when the program features are saved.
            $programTerm->forceFill(['program_features' => array_merge($programTerm->program_features ?? [], $data)])->save();
            Audit::record($user, 'program_features.configured', $programTerm, $data, $programTerm->program_id);
        });

        return response()->json(['data' => ProgramFeatures::for($programTerm->refresh())]);
    }

    /** Student profiles → a student → mark a required clearance Cleared or Pending. Only the result is stored. */
    public function clearance(Request $request, int $enrollment)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $record = StudentAccess::enrollments($request->user())->with('programTerm')->findOrFail($enrollment);
        $data = $request->validate([
            'kind' => ['required', Rule::in(ProgramFeatures::for($record->programTerm)['clearances'])],
            'status' => ['required', Rule::in(['cleared', 'pending'])],
        ]);
        $clearances = $record->clearances ?? [];
        $clearances[$data['kind']] = ['status' => $data['status'], 'by' => $request->user()->name, 'at' => now()->toIso8601String()];
        DB::transaction(function () use ($request, $record, $clearances, $data) {
            $record->forceFill(['clearances' => $clearances])->save();
            Audit::record($request->user(), 'clearance.updated', $record, $data, $record->programTerm->program_id);
        });

        return response()->json(['data' => $clearances[$data['kind']]]);
    }

    /** The intern's checklist of areas covered (the supervisor or the coordinator ticks them). */
    public function areas(Request $request, int $placement)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Supervisor, Role::Coordinator], true), 403);
        $record = PlacementAccess::query($user)->with('studentEnrollment.programTerm')->findOrFail($placement);
        abort_unless(in_array($record->status, [PlacementStatus::Active, PlacementStatus::Completed, PlacementStatus::Incomplete], true), 422, 'The internship has not started yet.');
        abort_if($user->role === Role::Supervisor && $record->supervisor_id !== $user->id, 403);
        $areas = ProgramFeatures::for($record->studentEnrollment->programTerm)['rotation_areas'];
        abort_if($areas === [], 422, 'This program has no rotation areas set up.');
        $data = $request->validate(['areas' => ['present', 'array'], 'areas.*' => ['string', 'distinct', Rule::in($areas)]]);
        $done = ['areas' => array_values($data['areas']), 'by' => $user->name, 'at' => now()->toIso8601String()];
        DB::transaction(function () use ($user, $record, $done) {
            $record->forceFill(['rotation_areas_done' => $done])->save();
            Audit::record($user, 'rotation_areas.updated', $record, ['areas' => $done['areas']], $record->studentEnrollment->programTerm->program_id);
        });

        return response()->json(['data' => $done]);
    }

    /** Certificates the student holds (for example TESDA NC II): name, who issued it, the year. */
    public function certificates(Request $request)
    {
        $user = $request->user();
        abort_unless($user->role === Role::Student, 403, 'Only students list certificates here.');
        $data = $request->validate([
            'certificates' => ['present', 'array', 'max:20'],
            'certificates.*.name' => ['required', 'string', 'min:2', 'max:150'],
            'certificates.*.issuer' => ['nullable', 'string', 'max:150'],
            'certificates.*.year' => ['nullable', 'integer', 'between:1990,'.(now()->year + 1)],
        ]);
        $list = array_values(array_map(fn ($item) => ['name' => trim($item['name']), 'issuer' => isset($item['issuer']) ? trim($item['issuer']) : null, 'year' => $item['year'] ?? null], $data['certificates']));
        DB::transaction(function () use ($user, $list) {
            $user->profile()->updateOrCreate([], [])->forceFill(['certificates' => $list === [] ? null : $list])->save();
            Audit::record($user, 'profile.certificates_updated', $user, ['count' => count($list)]);
            // Programs that match on certificates (BSIT) get the student's matching profile refreshed.
            if ($user->student) {
                RefreshSemanticEmbedding::dispatch('student', $user->student->id)->afterCommit();
            }
        });

        return response()->json(['data' => $list]);
    }
}
