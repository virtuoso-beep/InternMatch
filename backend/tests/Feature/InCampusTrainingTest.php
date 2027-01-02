<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\InCampusLog;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\HoursPlan;
use App\Services\PlacementReadiness;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** In-campus training (UM Training phase): student logs, coordinator approves, hours count and unlock deployment. */
class InCampusTrainingTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function setupBatch(?float $requiredHours = 12): array
    {
        $this->travelTo(CarbonImmutable::parse('2026-09-01 10:00', config('internmatch.timezone')));
        $program = Program::factory()->create(['code' => 'BSCRIM', 'required_ojt_hours' => 540]);
        $term = AcademicTerm::factory()->create(['starts_on' => '2026-08-01', 'ends_on' => '2026-12-31']);
        $batch = ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => $term->id]);
        $batch->forceFill(['program_features' => ['schedule' => ['duty_days' => [1, 2, 3, 4, 5, 6], 'hours_per_day' => 6, 'holidays' => [],
            'um_training' => ['starts_on' => '2026-08-10', 'ends_on' => '2026-10-24', 'counts' => true, 'required_hours' => $requiredHours]]]])->save();
        $enrollment = StudentEnrollment::factory()->create(['program_term_id' => $batch->id]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);

        return [$enrollment, $enrollment->student->user, $coordinator];
    }

    private function log(User $student, StudentEnrollment $enrollment, string $day, float $hours = 6)
    {
        return $this->actingAs($student)->postJson("/api/v1/enrollments/{$enrollment->id}/in-campus", ['work_date' => $day, 'hours' => $hours, 'activity' => 'Drills and lectures']);
    }

    public function test_student_logs_days_and_the_coordinator_approves_them_to_unlock_deployment(): void
    {
        [$enrollment, $student, $coordinator] = $this->setupBatch();
        $this->log($student, $enrollment, '2026-08-11')->assertCreated()->assertJsonPath('data.status', 'pending');
        $this->log($student, $enrollment, '2026-08-12')->assertCreated();

        $reasons = fn () => app(PlacementReadiness::class)->reasons($enrollment->fresh());
        $this->assertContains('In-campus training is not complete yet: 0 of 12 hours approved.', $reasons());

        $pending = $this->actingAs($coordinator)->getJson('/api/v1/in-campus-logs')->assertOk()->assertJsonPath('counts.pending', 2)->json('data');
        // One student's days (the Review hours window in Pending Approvals).
        $this->getJson("/api/v1/in-campus-logs?enrollment={$enrollment->id}")->assertOk()->assertJsonCount(2, 'data');
        $this->getJson('/api/v1/in-campus-logs?enrollment='.($enrollment->id + 999))->assertOk()->assertJsonCount(0, 'data')->assertJsonPath('counts.pending', 0);
        $this->postJson('/api/v1/in-campus-logs/approve', ['ids' => array_column($pending, 'id')])->assertOk()->assertJsonPath('approved', 2);

        $this->assertNotContains('In-campus training is not complete yet: 0 of 12 hours approved.', $reasons());
        $this->assertEmpty(array_filter($reasons(), fn ($r) => str_starts_with($r, 'In-campus training')));
        // Approved hours count toward the required practicum hours.
        $this->assertSame(720, HoursPlan::renderedMinutes($enrollment->fresh()));
        $this->assertSame(720, PlacementReadiness::certifiedMinutes([$enrollment->id])[$enrollment->id]);
        $this->actingAs($student)->getJson("/api/v1/enrollments/{$enrollment->id}/in-campus")->assertOk()
            ->assertJsonPath('data.summary.approved_hours', 12)->assertJsonPath('data.summary.complete', true);
    }

    public function test_logging_rules_and_returning_a_day(): void
    {
        [$enrollment, $student, $coordinator] = $this->setupBatch();
        $this->log($student, $enrollment, '2026-08-01')->assertUnprocessable(); // before the training
        $this->log($student, $enrollment, '2026-09-02')->assertUnprocessable(); // in the future
        $this->log($student, $enrollment, '2026-08-11', 7)->assertUnprocessable(); // over the daily hours
        $id = $this->log($student, $enrollment, '2026-08-11')->assertCreated()->json('data.id');

        $this->actingAs($coordinator)->postJson("/api/v1/in-campus-logs/{$id}/review", ['decision' => 'return'])->assertUnprocessable(); // needs a note
        $this->postJson("/api/v1/in-campus-logs/{$id}/review", ['decision' => 'return', 'note' => 'Write what you did.'])->assertOk()->assertJsonPath('data.status', 'returned');
        $this->assertDatabaseHas('notifications', ['notifiable_id' => $student->id]);

        // The student corrects the same day: it goes back to Pending.
        $this->log($student, $enrollment, '2026-08-11', 5)->assertCreated()->assertJsonPath('data.status', 'pending');
        $this->assertSame(1, InCampusLog::count());
        $this->postJson("/api/v1/in-campus-logs/{$id}/review", ['decision' => 'approve'])->assertForbidden(); // students cannot approve
        $this->actingAs($coordinator)->postJson("/api/v1/in-campus-logs/{$id}/review", ['decision' => 'approve'])->assertOk();
        $this->actingAs($student)->deleteJson("/api/v1/in-campus-logs/{$id}")->assertStatus(409); // approved stays
    }

    public function test_no_minimum_means_no_block_and_test_logs_stay_out_of_real_data(): void
    {
        [$enrollment, $student, $coordinator] = $this->setupBatch(null);
        $this->assertEmpty(array_filter(app(PlacementReadiness::class)->reasons($enrollment), fn ($r) => str_starts_with($r, 'In-campus training')));

        $this->log($student, $enrollment, '2026-08-11')->assertCreated();
        DB::table('in_campus_logs')->update(['is_synthetic' => true]);
        $this->actingAs($coordinator)->getJson('/api/v1/in-campus-logs')->assertOk()->assertJsonCount(0, 'data')->assertJsonPath('counts.pending', 0);
    }
}
