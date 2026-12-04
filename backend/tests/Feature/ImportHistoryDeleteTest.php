<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

/** An import in Import history can be deleted permanently by the person who made it; imported students stay. */
class ImportHistoryDeleteTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function import(User $owner): string
    {
        $id = (string) Str::uuid();
        DB::table('excel_imports')->insert(['id' => $id, 'user_id' => $owner->id, 'filename' => 'roster.xlsx', 'workbook' => '{}', 'module' => 'student',
            'result' => json_encode(['successful' => 1, 'updated' => 0, 'skipped' => 0, 'failed' => 0, 'rows' => []]), 'created_at' => now(), 'updated_at' => now()]);
        DB::table('import_credential_handoffs')->insert(['import_id' => $id, 'user_id' => $owner->id, 'encrypted_credentials' => 'x', 'expires_at' => now()->addHour()]);

        return $id;
    }

    public function test_the_owner_deletes_an_import_permanently_and_others_cannot(): void
    {
        $owner = User::factory()->withRole(Role::Coordinator)->create();
        $other = User::factory()->withRole(Role::Coordinator)->create();
        $student = User::factory()->withRole(Role::Student)->create();
        $id = $this->import($owner);

        $this->actingAs($other)->deleteJson("/api/v1/coordinator-imports/{$id}")->assertNotFound();
        $this->actingAs($student)->deleteJson("/api/v1/coordinator-imports/{$id}")->assertForbidden();
        $this->assertDatabaseHas('excel_imports', ['id' => $id]);

        $this->actingAs($owner)->getJson('/api/v1/coordinator-imports/history')->assertOk()->assertJsonPath('data.0.id', $id);
        $this->deleteJson("/api/v1/coordinator-imports/{$id}")->assertNoContent();
        $this->assertDatabaseMissing('excel_imports', ['id' => $id]);
        $this->assertDatabaseMissing('import_credential_handoffs', ['import_id' => $id]);
        $this->getJson('/api/v1/coordinator-imports/history')->assertOk()->assertJsonCount(0, 'data');
        $this->assertDatabaseHas('users', ['id' => $student->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'import.history_deleted', 'actor_id' => $owner->id]);
        $this->deleteJson("/api/v1/coordinator-imports/{$id}")->assertNotFound();
    }
}
