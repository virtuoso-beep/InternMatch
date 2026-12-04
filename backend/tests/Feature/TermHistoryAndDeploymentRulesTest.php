<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Jobs\RefreshSemanticEmbedding;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Services\StudentAccountImport;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/**
 * Current semester versus History, and who may be deployed:
 * closed terms move to History (nothing deleted), terms close after their end date, imports only go into an
 * open term, and a deployment starts only for a student with approved requirements and hours still to do.
 */
class TermHistoryAndDeploymentRulesTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** @return array{0: Placement, 1: User} an approved placement starting today, and its coordinator */
    private function approved(int $requiredHours = 8): array
    {
        $this->travelTo(now()->setDate(2026, 9, 21)->setTime(9, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'approved', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-09-21', 'ends_on' => '2026-10-30']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $placement->studentEnrollment->programTerm->program->update(['required_ojt_hours' => $requiredHours]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($placement->studentEnrollment->programTerm->program_id);

        return [$placement, $coordinator];
    }

    public function test_closed_terms_are_listed_under_history_and_nothing_is_deleted(): void
    {
        $current = StudentEnrollment::factory()->create();
        $past = StudentEnrollment::factory()->create();
        AcademicTerm::whereKey($past->programTerm->academic_term_id)->update(['is_active' => false]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach([$current->programTerm->program_id, $past->programTerm->program_id]);
        $this->actingAs($coordinator);

        $this->assertSame([$current->id], collect($this->getJson('/api/v1/enrollments')->assertOk()->json('data'))->pluck('id')->all());
        $this->assertSame([$past->id], collect($this->getJson('/api/v1/enrollments?period=history')->json('data'))->pluck('id')->all());
        $this->assertDatabaseHas('student_enrollments', ['id' => $past->id]);
    }

    public function test_terms_close_by_themselves_after_their_end_date(): void
    {
        $this->travelTo(now()->setDate(2027, 1, 5));
        $ended = AcademicTerm::factory()->create(['ends_on' => '2026-12-31', 'is_active' => true]);
        $running = AcademicTerm::factory()->create(['ends_on' => '2027-05-31', 'is_active' => true]);

        $this->artisan('internmatch:close-ended-terms --dry-run')->assertSuccessful();
        $this->assertTrue((bool) $ended->fresh()->is_active);
        $this->artisan('internmatch:close-ended-terms')->assertSuccessful();
        $this->assertFalse((bool) $ended->fresh()->is_active);
        $this->assertTrue((bool) $running->fresh()->is_active);
    }

    public function test_a_deployment_does_not_start_while_a_requirement_is_not_approved(): void
    {
        [$placement, $coordinator] = $this->approved();
        $type = RequirementType::factory()->create(['name' => 'Medical Certificate', 'kind' => 'document']);
        ProgramTermRequirement::create(['program_term_id' => $placement->studentEnrollment->program_term_id, 'requirement_type_id' => $type->id, 'is_required' => true, 'required_before_deployment' => true]);

        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/start")->assertUnprocessable()
            ->assertJsonPath('message', 'The deployment cannot start until these requirements are approved: Medical Certificate.');
        $this->assertSame('approved', $placement->fresh()->status->value);
    }

    public function test_a_student_who_already_finished_the_hours_is_not_deployed_again(): void
    {
        [$placement, $coordinator] = $this->approved(8);
        $earlier = Placement::factory()->create(['status' => 'completed', 'starts_on' => '2026-08-01', 'ends_on' => '2026-08-31', 'completed_at' => '2026-08-31 17:00:00', 'supervisor_id' => $placement->supervisor_id, 'student_enrollment_id' => $placement->student_enrollment_id]);
        TimeLog::factory()->create(['placement_id' => $earlier->id, 'status' => 'verified', 'verified_by' => $placement->supervisor_id, 'verified_at' => '2026-08-31 18:00:00', 'credited_minutes' => 8 * 60]);

        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/start")->assertUnprocessable()
            ->assertJsonPath('message', 'This student has already completed the required 8 internship hours.');
        $this->assertSame(0, DB::table('placements')->where('id', $placement->id)->where('status', 'active')->count());
    }

    public function test_students_cannot_be_imported_into_a_closed_term(): void
    {
        $term = AcademicTerm::factory()->create(['is_active' => false, 'name' => 'Old semester']);
        $admin = User::factory()->withRole(Role::Admin)->create();

        $this->expectExceptionMessage('The term Old semester is closed.');
        $this->withoutExceptionHandling();
        StudentAccountImport::inspect($admin, ['academic_term_id' => $term->id, 'program_id' => Program::factory()->create()->id, 'rows' => []]);
    }

    public function test_a_test_semester_can_be_opened_for_a_program_with_its_test_companies(): void
    {
        // The copied opportunity's matching profile is queued, not built here: tests never call the AI service.
        Queue::fake();
        $this->travelTo(now()->setDate(2026, 11, 27));
        $program = Program::factory()->create(['code' => 'TST', 'required_ojt_hours' => 400]);
        $host = HostEstablishment::factory()->create(['is_synthetic' => true]);
        $moa = Moa::factory()->create(['host_establishment_id' => $host->id]);
        $moa->programs()->attach($program->id);
        $opportunity = Opportunity::factory()->create(['host_establishment_id' => $host->id]);
        $opportunity->programs()->attach($program->id, ['capacity' => 2]);

        $this->artisan('internmatch:make-test-term TST')->assertSuccessful();
        $term = AcademicTerm::where('code', 'SYN-TST-2026-T')->firstOrFail();
        $this->assertTrue((bool) $term->is_synthetic);
        $this->assertTrue((bool) $term->is_active);
        $this->assertDatabaseHas('host_program_capacity', ['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => $term->id]);
        $this->assertDatabaseHas('opportunities', ['host_establishment_id' => $host->id, 'academic_term_id' => $term->id, 'status' => 'published', 'is_synthetic' => true]);
        Queue::assertPushed(RefreshSemanticEmbedding::class, fn ($job) => $job->kind === 'opportunity');
        // Running it again adds nothing.
        $this->artisan('internmatch:make-test-term TST')->assertSuccessful();
        $this->assertSame(1, Opportunity::where('academic_term_id', $term->id)->count());
    }
}
