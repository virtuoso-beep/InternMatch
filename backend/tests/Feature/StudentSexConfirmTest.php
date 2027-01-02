<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

class StudentSexConfirmTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_student_records_their_sex_in_profile_and_can_fix_it_until_placed(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $user = $enrollment->student->user;
        $this->actingAs($user)->getJson('/api/v1/me/sex')->assertOk()->assertJsonPath('data.sex', null);
        $this->postJson('/api/v1/me/sex', ['sex' => 'female'])->assertUnprocessable(); // must tick confirm
        $this->postJson('/api/v1/me/sex', ['sex' => 'other', 'confirm' => true])->assertUnprocessable();
        $this->postJson('/api/v1/me/sex', ['sex' => 'female', 'confirm' => true])->assertOk()->assertJsonPath('data.sex', 'female');
        $this->assertSame('female', $enrollment->student->fresh()->sex);
        $this->assertDatabaseHas('audit_logs', ['action' => 'student.sex_confirmed', 'actor_id' => $user->id]);
        // A mistake can be fixed by the student until they are placed.
        $this->postJson('/api/v1/me/sex', ['sex' => 'male', 'confirm' => true])->assertOk();
        $this->assertSame('male', $enrollment->student->fresh()->sex);
        $this->getJson('/api/v1/me/sex')->assertJsonPath('data.locked', false);
        // Once placed, only the coordinator can change it.
        Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'status' => 'approved']);
        $this->getJson('/api/v1/me/sex')->assertJsonPath('data.locked', true);
        $this->postJson('/api/v1/me/sex', ['sex' => 'female', 'confirm' => true])->assertStatus(409);
        $this->assertSame('male', $enrollment->student->fresh()->sex);
        // Other roles do not use this.
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->getJson('/api/v1/me/sex')->assertForbidden();
    }
}
