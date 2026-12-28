<?php

namespace App\Http\Controllers;

use App\Models\StudentEnrollment;
use App\Services\StudentAccess;
use App\Services\StudentEnrollmentManagement;
use Illuminate\Http\Request;

class StudentManagementController extends Controller
{
    /** Remove a student added by mistake (see StudentEnrollmentManagement::removeMistake). */
    public function remove(Request $request, int $enrollment)
    {
        $record = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $this->assertCurrentTerm($record);

        return response()->json(StudentEnrollmentManagement::removeMistake($request->user(), $record, $request->all()));
    }

    public function withdraw(Request $request, int $enrollment)
    {
        $record = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $this->assertCurrentTerm($record);

        return response()->json(['data' => StudentEnrollmentManagement::withdraw($request->user(), $record, $request->all())]);
    }

    public function update(Request $request, int $enrollment)
    {
        // Records of any semester, old or current, can be corrected (no year limit).
        $record = StudentAccess::enrollments($request->user())->findOrFail($enrollment);

        return response()->json(['data' => StudentEnrollmentManagement::update($request->user(), $record, $request->all())]);
    }

    /** Withdraw and Remove are for the current term only; in History use Move to next term or Not continuing. */
    private function assertCurrentTerm(StudentEnrollment $record): void
    {
        abort_unless((bool) $record->programTerm()->first()?->academicTerm?->is_active, 422, 'This term has ended. Use Edit, Move to next term or Not continuing in History.');
    }
}
