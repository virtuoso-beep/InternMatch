<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * "Include test data" is one switch for the whole app: with it off, test records are left out of every list;
 * with it on (include_synthetic=1), they are shown. Students and supervisors are never filtered.
 */
class TestDataSwitchCoversEveryListTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_coordinator_lists_hide_test_records_unless_the_switch_is_on(): void
    {
        $real = Placement::factory()->create(['status' => 'approved']);
        // The test student sits in a test semester of the same program (test students never go into real semesters).
        $testBatch = ProgramTerm::factory()->create(['program_id' => $real->studentEnrollment->programTerm->program_id, 'academic_term_id' => AcademicTerm::factory()->create(['is_synthetic' => true])->id]);
        $test = Placement::factory()->create(['status' => 'approved', 'student_enrollment_id' => StudentEnrollment::factory()->create(['program_term_id' => $testBatch->id])->id]);
        DB::table('placements')->where('id', $test->id)->update(['is_synthetic' => true]);
        DB::table('student_enrollments')->where('id', $test->student_enrollment_id)->update(['is_synthetic' => true]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($real->studentEnrollment->programTerm->program_id);
        $this->actingAs($coordinator);

        $this->getJson('/api/v1/placements')->assertOk()->assertJsonPath('counts.all', 1);
        // Switch on: the test records only, never the real ones.
        $this->getJson('/api/v1/placements?include_synthetic=1')->assertJsonPath('counts.all', 1);
        $this->assertSame([$real->student_enrollment_id], collect($this->getJson('/api/v1/enrollments')->json('data'))->pluck('id')->all());
        $this->assertSame([$test->student_enrollment_id], collect($this->getJson('/api/v1/enrollments?include_synthetic=1')->json('data'))->pluck('id')->all());
        $this->assertCount(1, $this->getJson('/api/v1/allocation')->json('students'));
        $this->assertSame([$test->student_enrollment_id], collect($this->getJson('/api/v1/allocation?include_synthetic=1')->json('students'))->pluck('id')->all());
    }

    public function test_admin_company_and_account_lists_follow_the_switch(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        HostEstablishment::factory()->create();
        $testHost = HostEstablishment::factory()->create();
        DB::table('host_establishments')->where('id', $testHost->id)->update(['is_synthetic' => true]);
        $testUser = User::factory()->withRole(Role::Student)->create();
        DB::table('users')->where('id', $testUser->id)->update(['is_synthetic' => true]);
        $this->actingAs($admin);

        $this->getJson('/api/v1/hosts')->assertOk()->assertJsonPath('counts.all', 1);
        $this->getJson('/api/v1/hosts?include_synthetic=1')->assertJsonPath('counts.all', 2);
        $this->assertNull($this->getJson('/api/v1/users')->json('counts.roles.student'));
        $this->assertSame(1, $this->getJson('/api/v1/users?include_synthetic=1')->json('counts.roles.student'));
    }
}
