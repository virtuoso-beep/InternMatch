<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\OpportunityEligibility;
use App\Services\PastResults;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** The BSA coordinator's questionnaire: past results, company requirements, and the meeting/visit log. */
class CoordinatorFactorsTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function eligible(): array
    {
        $this->travelTo(now()->setDate(2026, 9, 19));
        $enrollment = StudentEnrollment::factory()->create(['year_level' => 3]);
        $opportunity = Opportunity::factory()->create(['academic_term_id' => $enrollment->programTerm->academic_term_id]);
        $opportunity->programs()->attach($enrollment->programTerm->program_id, ['capacity' => 2]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $opportunity->host_establishment_id,
            'academic_term_id' => $opportunity->academic_term_id, 'program_id' => $enrollment->programTerm->program_id, 'capacity' => 2]);
        Moa::factory()->create(['host_establishment_id' => $opportunity->host_establishment_id])->programs()->attach($enrollment->programTerm->program_id);

        return [$enrollment, $opportunity];
    }

    public function test_company_year_level_requirement_excludes_students_below_it(): void
    {
        [$enrollment, $opportunity] = $this->eligible();
        $service = app(OpportunityEligibility::class);
        $this->assertNotNull($service->inspect($enrollment, $opportunity));
        $opportunity->update(['min_year_level' => 4]);
        $this->assertNull($service->inspect($enrollment, $opportunity->fresh()));
        $opportunity->update(['min_year_level' => 3]);
        $this->assertNotNull($service->inspect($enrollment, $opportunity->fresh()));
    }

    public function test_past_results_count_for_half_of_the_order(): void
    {
        // Skills alone would put 1 first; much better past results at 2 move it ahead. No history: unchanged order.
        $this->assertSame([1 => 0.9, 2 => 0.8], PastResults::blend([1 => 0.9, 2 => 0.8], [1 => null, 2 => null]));
        $blended = PastResults::blend([1 => 0.9, 2 => 0.85], [1 => 0.6, 2 => 0.95]);
        $this->assertGreaterThan($blended[1], $blended[2]);
        // A company with no history sits in the middle.
        $this->assertEqualsWithDelta(0.725, PastResults::blend([1 => 0.5, 2 => 0.9, 3 => 0.7], [1 => 0.6, 2 => 0.9, 3 => null])[3], 1e-6);
    }

    public function test_meetings_and_visits_are_recorded_by_the_coordinator_only(): void
    {
        $placement = Placement::factory()->create(['status' => 'approved']);
        $program = $placement->studentEnrollment->programTerm->program_id;
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        $this->actingAs($coordinator);
        $this->postJson("/api/v1/placements/{$placement->id}/visits", ['kind' => 'visit', 'held_on' => now('Asia/Manila')->addDays(2)->toDateString()])->assertUnprocessable();
        $id = $this->postJson("/api/v1/placements/{$placement->id}/visits", ['kind' => 'visit', 'held_on' => now('Asia/Manila')->toDateString(), 'mode' => 'in_person', 'notes' => 'Met the supervisor'])
            ->assertCreated()->json('id');
        $this->getJson("/api/v1/placements/{$placement->id}/visits")->assertOk()->assertJsonPath('data.0.kind', 'visit')->assertJsonPath('data.0.can_delete', true);

        $this->actingAs($placement->studentEnrollment->student->user)->getJson("/api/v1/placements/{$placement->id}/visits")->assertForbidden();
        $other = User::factory()->withRole(Role::Coordinator)->create();
        $this->actingAs($other)->postJson("/api/v1/placements/{$placement->id}/visits", ['kind' => 'meeting', 'held_on' => now('Asia/Manila')->toDateString()])->assertNotFound();
        $this->actingAs($coordinator)->deleteJson("/api/v1/monitoring-visits/$id")->assertNoContent();
        $this->assertDatabaseCount('monitoring_visits', 0);
    }
}
