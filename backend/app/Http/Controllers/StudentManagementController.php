<?php

namespace App\Http\Controllers;

use App\Models\StudentEnrollment;
use App\Services\StudentAccess;
use App\Services\StudentEnrollmentManagement;
use Illuminate\Http\Request;

class StudentManagementController extends Controller
{
    public function withdraw(Request $request, int $enrollment)
    {
        $record = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $this->assertCurrentTerm($record);

        return response()->json(['data' => StudentEnrollmentManagement::withdraw($request->user(), $record, $request->all())]);
    }

    public function update(Request $request, int $enrollment)
    {
        $record = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $this->assertCurrentTerm($record);

        return response()->json(['data' => StudentEnrollmentManagement::update($request->user(), $record, $request->all())]);
    }

    /** Past terms (History) are view-only: use Move to next term or Not continuing instead. */
    private function assertCurrentTerm(StudentEnrollment $record): void
    {
        abort_unless((bool) $record->programTerm()->first()?->academicTerm?->is_active, 422, 'This term has ended, so this record is view-only. Use Move to next term or Not continuing in History.');
    }
}
