<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Program;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

class CoordinatorAdministrationTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_coordinator_can_manage_accounts_like_an_administrator(): void
    {
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create(), 'web')
            ->getJson('/api/v1/users')->assertOk();
    }

    public function test_other_roles_cannot_manage_accounts(): void
    {
        foreach ([Role::Student, Role::Supervisor, Role::Dean] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create(), 'web')
                ->getJson('/api/v1/users')->assertForbidden();
        }
    }

    public function test_coordinator_cannot_create_an_administrator_account(): void
    {
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create(), 'web')
            ->postJson('/api/v1/users', [
                'name' => 'New Admin', 'email' => 'new-admin@example.test',
                'password' => 'Correct-Horse-9', 'role' => 'admin', 'status' => 'active',
            ])->assertForbidden();
        $this->assertDatabaseMissing('users', ['email' => 'new-admin@example.test']);
    }

    public function test_coordinator_cannot_edit_an_administrator_account(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();

        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create(), 'web')
            ->patchJson('/api/v1/users/'.$admin->id.'/access', ['status' => 'disabled'])
            ->assertForbidden();
        $this->assertSame('active', $admin->fresh()->status->value);
    }

    public function test_coordinator_can_read_backup_status_but_dean_cannot_change_chat_settings(): void
    {
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create(), 'web')
            ->getJson('/api/v1/backup-status')->assertOk();
        $this->actingAs(User::factory()->withRole(Role::Dean)->create(), 'web')
            ->putJson('/api/v1/chat/settings', ['enabled' => false])->assertForbidden();
    }

    public function test_coordinator_can_edit_only_assigned_programs(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $assigned = Program::factory()->create();
        $coordinator->programs()->attach($assigned->id);
        $other = Program::factory()->create();

        $this->actingAs($coordinator, 'web')
            ->patchJson('/api/v1/programs/'.$assigned->id, ['required_ojt_hours' => 420, 'internship_term' => '4th year'])->assertOk();
        $this->patchJson('/api/v1/programs/'.$other->id, ['required_ojt_hours' => 420, 'internship_term' => '4th year'])->assertForbidden();
    }
}
