<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

class MapTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_student_map_uses_saved_locations_and_does_not_expose_other_students_or_hosts(): void
    {
        $e = StudentEnrollment::factory()->create();
        $e->student->user->profile()->create(['latitude' => 7.44, 'longitude' => 125.8]);
        $host = HostEstablishment::factory()->create(['latitude' => 7.45, 'longitude' => 125.8]);
        $opportunity = Opportunity::factory()->create(['host_establishment_id' => $host->id, 'academic_term_id' => $e->programTerm->academic_term_id]);
        Placement::factory()->create(['student_enrollment_id' => $e->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $host->id, 'status' => 'approved']);
        HostEstablishment::factory()->create();
        $result = $this->actingAs($e->student->user)->getJson('/api/v1/map')->assertOk()->assertJsonCount(1, 'hosts')->assertJsonPath('student.latitude', 7.44)->assertJsonPath('hosts.0.id', $host->id)->assertJsonPath('distance_kind', 'straight_line');
        $this->assertEqualsWithDelta(1.11195, $result->json('hosts.0.distance_km'), 0.0001);
        $other = StudentEnrollment::factory()->create();
        $this->getJson('/api/v1/map?enrollment_id='.$other->id)->assertNotFound();
        $this->actingAs(User::factory()->withRole(Role::Dean)->create())->getJson('/api/v1/map?enrollment_id='.$e->id)->assertForbidden();
    }

    public function test_missing_coordinates_are_not_replaced_with_demo_locations(): void
    {
        $e = StudentEnrollment::factory()->create();
        $this->actingAs($e->student->user)->getJson('/api/v1/map')->assertOk()->assertJsonPath('student', null)->assertJsonCount(0, 'hosts');
    }

    public function test_default_view_shows_only_deployed_interns_and_their_companies(): void
    {
        $active = Placement::factory()->create(['status' => 'active', 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => '2026-08-10', 'ends_on' => '2026-12-18']);
        $active->hostEstablishment->update(['latitude' => 7.4478, 'longitude' => 125.8078]);
        $active->studentEnrollment->student->user->profile()->updateOrCreate([], ['latitude' => 7.40, 'longitude' => 125.80]);
        $program = $active->studentEnrollment->programTerm->program_id;
        // A company in the same program with no deployed intern stays off the default view.
        $idle = HostEstablishment::factory()->create(['latitude' => 7.5, 'longitude' => 125.9]);
        $finished = Placement::factory()->create(['status' => 'completed', 'completed_at' => now(), 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => '2026-01-10']);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach([$program, $finished->studentEnrollment->programTerm->program_id]);

        $result = $this->actingAs($coordinator)->getJson('/api/v1/map?include_synthetic=1')->assertOk()->assertJsonPath('view', 'deployed');
        $this->assertSame([$active->host_establishment_id], collect($result->json('hosts'))->pluck('id')->all());
        $this->assertSame(7.4478, $result->json('hosts.0.latitude'));
        $this->assertSame(1, $result->json('hosts.0.interns_count'));
        $this->assertCount(1, $result->json('interns'));
        $this->assertSame(7.4, $result->json('interns.0.latitude'));
        $this->assertNotNull($result->json('interns.0.distance_km'));
        $this->assertNotContains($idle->id, collect($result->json('hosts'))->pluck('id')->all());

        // The Dean sees the companies and the count, never the interns' home locations.
        $dean = User::factory()->withRole(Role::Dean)->create();
        $dean->programs()->attach($program);
        $deanView = $this->actingAs($dean)->getJson('/api/v1/map?include_synthetic=1')->assertOk();
        $this->assertSame([$active->host_establishment_id], collect($deanView->json('hosts'))->pluck('id')->all());
        $this->assertNull($deanView->json('interns.0.latitude'));

        // "All establishments" still lists every company in scope.
        $this->actingAs($coordinator)->getJson('/api/v1/map?view=all&include_synthetic=1')->assertOk()->assertJsonPath('view', 'all');
    }
}
