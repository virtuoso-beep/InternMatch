<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

class InternProfileTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_supervisor_sees_the_profile_of_their_own_intern_only(): void
    {
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-09-01', 'ends_on' => '2026-09-30']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $student = $placement->studentEnrollment->student;
        $student->forceFill(['sex' => 'female'])->save();
        $student->user->profile()->updateOrCreate([], ['contact_number' => '+639171234567', 'address' => 'Purok 1, Tagum City']);

        $response = $this->actingAs($supervisor)->getJson("/api/v1/placements/{$placement->id}/intern-profile")->assertOk()
            ->assertJsonPath('data.name', $student->user->name)->assertJsonPath('data.sex', 'female')
            ->assertJsonPath('data.contact_number', '+639171234567')->assertJsonPath('data.status', 'active');
        // The home address is not shown to the supervisor.
        $this->assertStringNotContainsString('Purok 1', $response->getContent());

        // Another supervisor's intern, and students, cannot be opened.
        $other = Placement::factory()->create(['status' => 'active', 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => '2026-09-01']);
        $this->getJson("/api/v1/placements/{$other->id}/intern-profile")->assertNotFound();
        $this->actingAs($student->user)->getJson("/api/v1/placements/{$placement->id}/intern-profile")->assertForbidden();
    }
}
