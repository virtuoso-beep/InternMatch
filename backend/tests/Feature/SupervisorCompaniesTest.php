<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

/** A supervisor can be linked to several companies: the session names them and the intern list can show one at a time. */
class SupervisorCompaniesTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_supervisor_sees_their_companies_and_can_filter_interns_by_company(): void
    {
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        // Each placement brings its own company and opportunity; the supervisor is linked to both companies.
        $one = Placement::factory()->create(['status' => 'approved', 'supervisor_id' => $supervisor->id]);
        $two = Placement::factory()->create(['status' => 'approved', 'supervisor_id' => $supervisor->id]);
        Placement::factory()->create(['status' => 'approved', 'supervisor_id' => $supervisor->id, 'host_establishment_id' => $two->host_establishment_id, 'opportunity_id' => $two->opportunity_id]);
        [$first, $second] = [HostEstablishment::find($one->host_establishment_id), HostEstablishment::find($two->host_establishment_id)];
        $first->update(['name' => 'Alpha Office']);
        $second->update(['name' => 'Beta Office']);
        $supervisor->hostEstablishments()->attach([$first->id, $second->id]);
        $this->actingAs($supervisor);

        $this->getJson('/api/v1/session')->assertOk()
            ->assertJsonPath('data.companies.0.name', 'Alpha Office')->assertJsonPath('data.companies.1.name', 'Beta Office')
            ->assertJsonPath('data.program_label', '2 companies');
        $all = $this->getJson('/api/v1/placements')->assertOk()->assertJsonPath('counts.all', 3);
        $this->assertSame(1, $all->json('counts.hosts.'.$first->id));
        $this->assertSame(2, $all->json('counts.hosts.'.$second->id));
        $this->getJson("/api/v1/placements?host_id={$second->id}")->assertJsonPath('counts.all', 2)->assertJsonPath('total', 2);
    }
}
