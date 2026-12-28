<?php

namespace App\Services;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Support\SyntheticData;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class EnrollmentProvisioning
{
    public static function create(User $actor, array $input): StudentEnrollment
    {
        // Registry provisioning is technical administration, never placement approval.
        abort_unless($actor->hasPermission(Permission::ManageAcademicRecords), 403);
        // Coordinators provision only into programs they are assigned to.
        abort_unless($actor->role === Role::Admin || $actor->programs()->whereKey((int) ($input['program_id'] ?? 0))->exists(), 403);
        $data = Validator::make($input, [
            'user_id' => ['required_without:student_email', Rule::prohibitedIf(filled($input['student_email'] ?? null)), 'integer', 'exists:users,id'], 'student_email' => ['required_without:user_id', 'email', 'exists:users,email'], 'student_number' => ['required', 'string', 'max:50'],
            'program_id' => ['required', 'integer', 'exists:programs,id'],
            'academic_term_id' => ['required', 'integer', 'exists:academic_terms,id'],
            'year_level' => ['required', 'integer', 'min:1', 'max:99'], 'enrolled_on' => ['required', 'date'],
            'target_completion_on' => ['nullable', 'date', 'after_or_equal:enrolled_on'],
        ])->validate();
        $record = DB::transaction(function () use ($data, $actor) {
            $user = (isset($data['user_id']) ? User::whereKey($data['user_id']) : User::where('email', $data['student_email'])->where('is_synthetic', SyntheticData::savingAsTest()))->lockForUpdate()->firstOrFail();
            abort_unless($user->role === Role::Student, 422, 'Enrollment requires a student account.');
            $program = Program::whereKey($data['program_id'])->lockForUpdate()->firstOrFail();
            if (! $program->is_active || $program->required_ojt_hours === null) {
                throw ValidationException::withMessages(['program_id' => 'Configure department-confirmed program hours before enrollment.']);
            }
            $semester = AcademicTerm::findOrFail($data['academic_term_id']);
            abort_if($semester->archived_at !== null, 422, 'This semester is archived.');
            // Test students go only into test semesters, real students only into real semesters.
            SyntheticData::ensureSameEnvironment($semester, (bool) $user->is_synthetic);
            // A Student ID is unique within the account's world (test or real); the other world is never read.
            $existing = Student::where('student_number', $data['student_number'])->where('is_synthetic', (bool) $user->is_synthetic)->first();
            if ($existing && $existing->user_id !== $user->id) {
                throw ValidationException::withMessages(['student_number' => 'This student number belongs to another account.']);
            }
            $student = $user->student()->first();
            if ($student && $student->student_number !== $data['student_number']) {
                throw ValidationException::withMessages(['student_number' => 'The account already has a different student number.']);
            }
            if (! $student) {
                $student = (new Student(['user_id' => $user->id, 'student_number' => $data['student_number']]))->forceFill(['is_synthetic' => (bool) $user->is_synthetic]);
                $student->save();
            }
            $term = ProgramTerm::firstOrCreate(['program_id' => $program->id, 'academic_term_id' => $data['academic_term_id']], ['required_minutes' => $program->required_ojt_hours * 60]);
            abort_if(! $term->wasRecentlyCreated && $term->is_active === false, 422, 'This batch is turned off. Turn it on in Add student, Manage semesters first.');
            ProgramRequirementTemplates::apply($term);
            if ($student->enrollments()->where('program_term_id', $term->id)->exists()) {
                throw ValidationException::withMessages(['program_id' => 'The student is already enrolled in this program and term.']);
            }
            $enrollment = (new StudentEnrollment([
                'student_id' => $student->id, 'program_term_id' => $term->id, 'year_level' => $data['year_level'],
                'required_minutes' => $program->required_ojt_hours * 60, 'status' => 'enrolled',
                'enrolled_on' => $data['enrolled_on'], 'target_completion_on' => $data['target_completion_on'] ?? null,
            ]))->forceFill(['is_synthetic' => (bool) $user->is_synthetic]);
            $enrollment->save();
            Audit::record($actor, 'student.enrolled', $enrollment, ['program_id' => $program->id, 'academic_term_id' => $term->academic_term_id], $program->id);

            return $enrollment;
        });

        return $record;
    }
}
