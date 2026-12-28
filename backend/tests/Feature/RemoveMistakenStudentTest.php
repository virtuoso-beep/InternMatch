<?php

namespace Tests\Feature;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

class RemoveMistakenStudentTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function setupCoordinator(): array
    {
        $program = Program::factory()->create(['code' => 'BSA', 'name' => 'BS Accountancy', 'required_ojt_hours' => 400]);
        $term = AcademicTerm::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($program);
        $this->actingAs($actor);

        return [$actor, $program, $term];
    }

    private function add(Program $program, AcademicTerm $term, array $changes = [], string $query = ''): StudentEnrollment
    {
        $body = array_replace(['student_id' => '150123', 'first_name' => 'Ana', 'middle_name' => null, 'last_name' => 'Cruz', 'email' => 'ana.cruz@example.com', 'year_level' => 4,
            'program_id' => $program->id, 'academic_term_id' => $term->id], $changes);
        $this->postJson('/api/v1/students/manual'.$query, $body)->assertCreated();

        return StudentEnrollment::whereHas('student', fn ($q) => $q->where('student_number', $body['student_id'])->where('is_synthetic', $query !== ''))->sole();
    }

    public function test_a_student_added_by_mistake_is_removed_and_can_be_added_again(): void
    {
        [, $program, $term] = $this->setupCoordinator();
        Notification::fake();
        $enrollment = $this->add($program, $term);
        $userId = $enrollment->student->user_id;

        $this->postJson("/api/v1/enrollments/{$enrollment->id}/remove", ['reason' => ''])->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->postJson("/api/v1/enrollments/{$enrollment->id}/remove", ['reason' => 'Wrong Student ID'])->assertOk()
            ->assertJsonPath('removed', ['enrollment', 'student record', 'account']);

        $this->assertDatabaseMissing('student_enrollments', ['id' => $enrollment->id]);
        $this->assertDatabaseMissing('students', ['student_number' => '150123']);
        $this->assertNull(User::withTrashed()->find($userId));
        $this->assertDatabaseHas('audit_logs', ['action' => 'student.removed_as_mistake']);

        // The same Student ID and e-mail can be entered again, correctly.
        $this->add($program, $term);
        $this->assertSame(1, Student::where('student_number', '150123')->count());
    }

    public function test_a_withdrawn_student_added_by_mistake_can_still_be_removed(): void
    {
        [, $program, $term] = $this->setupCoordinator();
        Notification::fake();
        $enrollment = $this->add($program, $term);
        $this->postJson("/api/v1/enrollments/{$enrollment->id}/withdraw", ['reason' => 'Entered by mistake'])->assertOk();

        $this->postJson("/api/v1/enrollments/{$enrollment->id}/remove", ['reason' => 'Entered by mistake'])->assertOk()
            ->assertJsonPath('removed', ['enrollment', 'student record', 'account']);
        $this->assertDatabaseMissing('students', ['student_number' => '150123']);
    }

    public function test_a_student_with_any_history_is_not_removed(): void
    {
        [, $program, $term] = $this->setupCoordinator();
        Notification::fake();

        // Activated account.
        $activated = $this->add($program, $term);
        DB::table('users')->where('id', $activated->student->user_id)->update(['status' => AccountStatus::Active->value]);
        $this->postJson("/api/v1/enrollments/{$activated->id}/remove", ['reason' => 'Entered twice'])->assertUnprocessable()->assertJsonValidationErrors('reason');
        $this->assertDatabaseHas('student_enrollments', ['id' => $activated->id]);

        // A record pointing to the enrollment (a placement).
        $placed = $this->add($program, $term, ['student_id' => '150124', 'email' => 'b@example.com']);
        Placement::factory()->create(['student_enrollment_id' => $placed->id]);
        $this->postJson("/api/v1/enrollments/{$placed->id}/remove", ['reason' => 'Entered twice'])->assertUnprocessable();
        $this->assertDatabaseHas('student_enrollments', ['id' => $placed->id]);
    }

    public function test_only_the_enrollment_goes_when_the_student_has_another_term(): void
    {
        [, $program, $term] = $this->setupCoordinator();
        Notification::fake();
        $enrollment = $this->add($program, $term);
        $other = ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => AcademicTerm::factory()->create()->id]);
        StudentEnrollment::factory()->create(['student_id' => $enrollment->student_id, 'program_term_id' => $other->id]);

        $this->postJson("/api/v1/enrollments/{$enrollment->id}/remove", ['reason' => 'Wrong semester'])->assertOk()->assertJsonPath('removed', ['enrollment']);
        $this->assertDatabaseHas('students', ['id' => $enrollment->student_id]);
        $this->assertDatabaseHas('users', ['id' => $enrollment->student->user_id]);
    }

    public function test_removing_a_real_student_never_touches_the_test_twin_and_other_programs_cannot(): void
    {
        [, $program, $term] = $this->setupCoordinator();
        Notification::fake();
        // The test twin lives in a test semester (test students never go into real semesters).
        $testTerm = AcademicTerm::factory()->create(['is_synthetic' => true]);
        $test = $this->add($program, $testTerm, [], '?include_synthetic=1');
        $real = $this->add($program, $term);

        $this->postJson("/api/v1/enrollments/{$real->id}/remove", ['reason' => 'Wrong Student ID'])->assertOk();
        $this->assertDatabaseHas('student_enrollments', ['id' => $test->id]);
        $this->assertSame('ana.cruz@example.com', $test->student->user->fresh()->email);

        $outsider = User::factory()->withRole(Role::Coordinator)->create();
        $outsider->programs()->attach(Program::factory()->create(['code' => 'BSIT']));
        $this->actingAs($outsider)->postJson("/api/v1/enrollments/{$test->id}/remove?include_synthetic=1", ['reason' => 'Not mine'])->assertNotFound();
        $this->assertDatabaseHas('student_enrollments', ['id' => $test->id]);
    }
}
