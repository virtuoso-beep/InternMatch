<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\TimeLog;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\Concerns\OfficialEvaluations;
use Tests\TestCase;

/**
 * A student who does not finish the program's required hours: the deployment ends as incomplete (with a
 * reason, hours kept), the student can be placed again, and finishing counts the hours of every placement.
 */
class UnfinishedHoursTest extends TestCase
{
    use LazilyRefreshDatabase;
    use OfficialEvaluations;

    /** @return array{0: Placement, 1: User} an active placement in a 10-hour program, and its coordinator */
    private function active(): array
    {
        $this->travelTo(now()->setDate(2026, 9, 21)->setTime(9, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-09-01', 'ends_on' => '2026-10-30']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $placement->studentEnrollment->programTerm->program->update(['required_ojt_hours' => 10]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($placement->studentEnrollment->programTerm->program_id);

        return [$placement, $coordinator];
    }

    private function hours(Placement $placement, int $hours): void
    {
        TimeLog::factory()->create(['placement_id' => $placement->id, 'status' => 'verified', 'verified_by' => $placement->supervisor_id,
            'verified_at' => now(), 'credited_minutes' => $hours * 60]);
    }

    public function test_an_unfinished_deployment_ends_as_incomplete_with_a_reason_and_keeps_its_hours(): void
    {
        [$placement, $coordinator] = $this->active();
        $this->hours($placement, 6);
        TimeLog::factory()->create(['placement_id' => $placement->id, 'status' => 'pending', 'time_in' => '2026-09-15 08:00:00', 'time_out' => '2026-09-15 12:00:00', 'work_date' => '2026-09-15']);

        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/end-incomplete", ['reason' => ''])->assertUnprocessable();
        $this->postJson("/api/v1/placements/{$placement->id}/end-incomplete", ['reason' => 'Company closed the office.'])->assertOk()
            ->assertJsonPath('data.status', 'incomplete')->assertJsonPath('data.certified_minutes', 360)
            ->assertJsonPath('data.closure_reason', 'Company closed the office.');
        $this->assertDatabaseHas('audit_logs', ['action' => 'placement.ended_incomplete', 'subject_id' => $placement->id]);
        $this->postJson("/api/v1/placements/{$placement->id}/end-incomplete", ['reason' => 'Again please.'])->assertConflict();
    }

    public function test_the_student_finishes_the_remaining_hours_at_another_placement(): void
    {
        [$first, $coordinator] = $this->active();
        $this->hours($first, 6);
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$first->id}/end-incomplete", ['reason' => 'Stopped attending.'])->assertOk();

        // Pending Approvals shows what is still owed: 6 of 10 hours done.
        $student = collect($this->getJson('/api/v1/allocation')->assertOk()->json('students'))->firstWhere('id', $first->student_enrollment_id);
        $this->assertSame([6, 10], [(int) $student['hours_done'], (int) $student['hours_required']]);
        $this->assertNotContains('Enrollment already has a current or completed placement.', $student['reasons']);

        // A second placement: 4 more hours finish the program's 10 (6 + 4), so it can end as completed.
        $second = Placement::factory()->create(['status' => 'active', 'student_enrollment_id' => $first->student_enrollment_id, 'supervisor_id' => $first->supervisor_id, 'starts_on' => '2026-09-21', 'ends_on' => '2026-10-30']);
        $this->hours($second, 4);
        $this->postJson("/api/v1/placements/{$second->id}/certify-hours")->assertOk();
        $this->submitOfficialEvaluations($second);
        $this->postJson("/api/v1/placements/{$second->id}/end")->assertOk()->assertJsonPath('data.status', 'completed');
    }

    public function test_a_deployment_still_short_of_the_hours_cannot_end_as_completed(): void
    {
        [$placement, $coordinator] = $this->active();
        $this->hours($placement, 6);
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/certify-hours")->assertOk();
        $this->postJson("/api/v1/placements/{$placement->id}/end")->assertUnprocessable()
            ->assertJsonPath('message', 'Certified hours (6) are below the required 10 hours. End it as incomplete instead, so the student can finish the remaining hours at another placement.');
    }
}
