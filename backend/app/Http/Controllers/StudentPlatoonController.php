<?php

namespace App\Http\Controllers;

use App\Enums\EnrollmentStatus;
use App\Enums\Role;
use App\Models\RotationPlatoon;
use App\Models\StudentEnrollment;
use App\Services\Audit;
use App\Services\StudentAccess;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Student: pick their own platoon (ALPHA, BRAVO, ...) in a batch with station rotation. The coordinator can still
 * change it in Monitoring settings. Only platoons of the student's own batch can be picked.
 */
class StudentPlatoonController extends Controller
{
    private function enrollment(Request $request, int $enrollment): StudentEnrollment
    {
        abort_unless($request->user()->role === Role::Student, 403);

        return StudentAccess::enrollments($request->user())->with('programTerm.program')->findOrFail($enrollment);
    }

    private function payload(StudentEnrollment $enrollment): array
    {
        return [
            'enrollment_id' => $enrollment->id,
            'program' => $enrollment->programTerm->program?->code,
            'platoon_id' => $enrollment->rotation_platoon_id,
            'platoons' => RotationPlatoon::where('program_term_id', $enrollment->program_term_id)->orderBy('sort')->orderBy('name')->get(['id', 'name']),
            'can_change' => $enrollment->status === EnrollmentStatus::Enrolled,
            // Programs with station rotation (BSCRIM) always show the box, even before platoons are made.
            'uses_rotation' => in_array($enrollment->programTerm->program?->code, (array) config('internmatch.rotation.programs', []), true),
        ];
    }

    public function show(Request $request, int $enrollment)
    {
        return response()->json(['data' => $this->payload($this->enrollment($request, $enrollment))]);
    }

    public function update(Request $request, int $enrollment)
    {
        $record = $this->enrollment($request, $enrollment);
        abort_unless($record->status === EnrollmentStatus::Enrolled, 422, 'This enrollment is closed.');
        $data = $request->validate([
            'platoon_id' => ['required', 'integer', Rule::exists('rotation_platoons', 'id')->where('program_term_id', $record->program_term_id)],
        ], ['platoon_id.exists' => 'Pick a platoon of your own batch.']);
        $before = $record->rotation_platoon_id;
        $record->forceFill(['rotation_platoon_id' => $data['platoon_id']])->save();
        if ($before !== $record->rotation_platoon_id) {
            Audit::record($request->user(), 'rotation.platoon_chosen_by_student', $record, ['from' => $before, 'to' => $record->rotation_platoon_id], $record->programTerm->program_id);
        }

        return response()->json(['data' => $this->payload($record->refresh())]);
    }
}
