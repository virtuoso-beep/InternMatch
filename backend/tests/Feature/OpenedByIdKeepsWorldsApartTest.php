<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

/**
 * Test data and real data stay apart also when a record is opened by its id (not only in the lists):
 * a test account never reaches a real record, and an account in Real data never reaches a test record.
 */
class OpenedByIdKeepsWorldsApartTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** @return array{0: Program, 1: StudentEnrollment, 2: StudentEnrollment} a real and a test enrollment of one program */
    private function program(): array
    {
        $program = Program::factory()->create();
        $term = ProgramTerm::factory()->create(['program_id' => $program->id]);
        $real = StudentEnrollment::factory()->create(['program_term_id' => $term->id, 'is_synthetic' => false]);
        $test = StudentEnrollment::factory()->create(['program_term_id' => $term->id, 'is_synthetic' => true]);

        return [$program, $real, $test];
    }

    private function coordinator(Program $program, bool $test): User
    {
        $user = User::factory()->withRole(Role::Coordinator)->create(['is_synthetic' => $test]);
        $user->programs()->attach($program);

        return $user;
    }

    public function test_real_coordinator_opens_real_records_and_not_test_records_by_id(): void
    {
        [$program, $real, $test] = $this->program();
        $this->actingAs($this->coordinator($program, false));

        $this->getJson("/api/v1/enrollments/{$real->id}/requirements")->assertOk();
        $this->getJson("/api/v1/enrollments/{$test->id}/requirements")->assertNotFound();
        $this->getJson("/api/v1/coordinator-students/{$test->id}/history")->assertNotFound();
    }

    public function test_the_test_data_switch_keeps_working_for_a_real_coordinator(): void
    {
        [$program, $real, $test] = $this->program();
        $this->actingAs($this->coordinator($program, false));

        $this->getJson("/api/v1/enrollments/{$test->id}/requirements?include_synthetic=1")->assertOk();
        $this->getJson("/api/v1/enrollments/{$real->id}/requirements?include_synthetic=1")->assertOk();
    }

    public function test_a_test_account_opens_test_records_and_never_real_ones(): void
    {
        [$program, $real, $test] = $this->program();
        $this->actingAs($this->coordinator($program, true));

        $this->getJson("/api/v1/enrollments/{$test->id}/requirements")->assertOk();
        $this->getJson("/api/v1/enrollments/{$real->id}/requirements")->assertNotFound();
        $this->getJson("/api/v1/enrollments/{$real->id}/requirements?include_synthetic=1")->assertNotFound();
        $this->getJson("/api/v1/coordinator-students/{$real->id}/history")->assertNotFound();
    }

    public function test_placements_opened_by_id_keep_the_worlds_apart_too(): void
    {
        [$program, $real, $test] = $this->program();
        $realPlacement = Placement::factory()->create(['student_enrollment_id' => $real->id, 'is_synthetic' => false]);
        $testPlacement = Placement::factory()->create(['student_enrollment_id' => $test->id, 'is_synthetic' => true]);

        $this->actingAs($this->coordinator($program, false));
        $this->getJson("/api/v1/placements/{$realPlacement->id}/monitoring")->assertOk();
        $this->getJson("/api/v1/placements/{$testPlacement->id}/monitoring")->assertNotFound();

        $this->actingAs($this->coordinator($program, true));
        $this->getJson("/api/v1/placements/{$testPlacement->id}/monitoring")->assertOk();
        $this->getJson("/api/v1/placements/{$realPlacement->id}/monitoring")->assertNotFound();
    }
}
