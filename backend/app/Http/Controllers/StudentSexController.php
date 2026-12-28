<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\Student;
use App\Services\Audit;
use Illuminate\Http\Request;

/**
 * Profile: the student records their sex as on their school record (used for male-only and female-only companies).
 * The system never guesses it. The student can fix a mistake until they are placed; after that only the
 * coordinator can change it (Edit enrollment).
 */
class StudentSexController extends Controller
{
    public function show(Request $request)
    {
        abort_unless($request->user()->role === Role::Student, 403);

        $student = $request->user()->student;

        return response()->json(['data' => ['sex' => $student?->sex, 'locked' => $student !== null && $this->placed($student)]], headers: ['Cache-Control' => 'no-store']);
    }

    /** Placed at a company (pending, approved, active or completed): the sex can no longer be changed by the student. */
    private function placed(Student $student): bool
    {
        return Placement::whereIn('student_enrollment_id', $student->enrollments()->select('id'))
            ->whereIn('status', ['pending', 'approved', 'active', 'completed'])->exists();
    }

    public function store(Request $request)
    {
        abort_unless($request->user()->role === Role::Student, 403);
        $student = $request->user()->student;
        abort_unless($student, 404);
        $data = $request->validate(['sex' => ['required', 'in:male,female'], 'confirm' => ['accepted']],
            ['confirm.accepted' => 'Tick the box to confirm.']);
        abort_if($student->sex !== null && $this->placed($student), 409, 'You are already placed. Ask your coordinator to correct it.');
        $before = $student->sex;
        $student->forceFill(['sex' => $data['sex']])->save();
        Audit::record($request->user(), 'student.sex_confirmed', $student, ['before' => $before, 'after' => $data['sex']]);

        return response()->json(['data' => ['sex' => $student->sex]]);
    }
}
