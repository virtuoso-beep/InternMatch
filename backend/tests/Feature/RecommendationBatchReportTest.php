<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Program;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

class RecommendationBatchReportTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_only_coordinators_can_read_batch_reports(): void
    {
        foreach ([Role::Student, Role::Supervisor, Role::Dean] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create(), 'web')
                ->getJson('/api/v1/recommendation-batch-reports')->assertForbidden();
        }
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create(), 'web')
            ->getJson('/api/v1/recommendation-batch-reports')->assertOk()
            ->assertJsonStructure(['data', 'total', 'last_page']);
    }

    public function test_coordinator_deletes_own_program_run_for_good(): void
    {
        $program = Program::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program->id);
        $id = DB::table('recommendation_batch_reports')->insertGetId(['program_id' => $program->id, 'user_id' => $coordinator->id,
            'results' => json_encode([['enrollment_id' => 1, 'status' => 'Skipped', 'reason' => 'x']]), 'contains_synthetic' => false, 'created_at' => now()]);

        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->deleteJson("/api/v1/recommendation-batch-reports/{$id}")->assertNotFound();
        $this->actingAs($coordinator)->deleteJson("/api/v1/recommendation-batch-reports/{$id}")->assertNoContent();
        $this->assertDatabaseMissing('recommendation_batch_reports', ['id' => $id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'recommendation_batch.deleted']);
    }
}
