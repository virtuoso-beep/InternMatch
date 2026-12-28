<?php

namespace Tests\Feature;

use App\Models\AcademicTerm;
use App\Models\StudentEnrollment;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** A semester stays current until the next one of its environment has begun; nothing is hidden or deleted early. */
class AdvanceTermsTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function term(string $starts, string $ends, bool $active = true, bool $test = false): AcademicTerm
    {
        return AcademicTerm::factory()->create(['starts_on' => $starts, 'ends_on' => $ends, 'is_active' => $active, 'is_synthetic' => $test]);
    }

    public function test_a_semester_stays_current_after_its_end_date_until_the_next_one_begins(): void
    {
        $this->travelTo(now()->setDate(2027, 1, 5));
        $ended = $this->term('2026-08-10', '2026-12-18');
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertTrue((bool) $ended->fresh()->is_active);

        $this->term('2027-08-10', '2027-12-18', active: true);
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertTrue((bool) $ended->fresh()->is_active);
    }

    public function test_the_semester_closes_only_on_the_day_the_next_one_begins(): void
    {
        $current = $this->term('2026-08-10', '2026-12-18');
        $this->travelTo(now()->setDate(2027, 1, 4)->setTime(4, 0)); // noon in the Philippines, so the day is the same at any hour the test runs
        $this->term('2027-01-05', '2027-05-31', active: true);

        $this->travelTo(now()->setDate(2027, 1, 4)->setTime(4, 0));
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertTrue((bool) $current->fresh()->is_active);

        $this->travelTo(now()->setDate(2027, 1, 5)->setTime(4, 0));
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertFalse((bool) $current->fresh()->is_active);
        $this->assertDatabaseHas('audit_logs', ['action' => 'academic_term.closed_automatically', 'subject_id' => $current->id]);
    }

    public function test_closing_moves_records_to_history_and_deletes_nothing(): void
    {
        $this->travelTo(now()->setDate(2027, 1, 5));
        $old = StudentEnrollment::factory()->create();
        $this->term('2027-01-05', '2027-05-31', active: true);
        $old->programTerm->academicTerm->update(['starts_on' => '2026-08-10', 'ends_on' => '2026-12-18']);
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertFalse((bool) $old->programTerm->academicTerm->fresh()->is_active);
        $this->assertDatabaseHas('student_enrollments', ['id' => $old->id]);
    }

    public function test_a_real_semester_does_not_close_a_test_semester(): void
    {
        $this->travelTo(now()->setDate(2027, 1, 5));
        $test = $this->term('2026-08-10', '2026-12-18', test: true);
        $this->term('2027-01-02', '2027-05-31', active: true);
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertTrue((bool) $test->fresh()->is_active);
    }

    public function test_the_latest_semester_is_reopened_when_an_earlier_run_closed_it(): void
    {
        $this->travelTo(now()->setDate(2026, 12, 27));
        $current = $this->term('2026-08-10', '2026-12-18', active: false);
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertTrue((bool) $current->fresh()->is_active);
        $this->assertDatabaseHas('audit_logs', ['action' => 'academic_term.reopened_automatically', 'subject_id' => $current->id]);
    }

    public function test_a_semester_closed_by_hand_is_not_reopened(): void
    {
        $this->travelTo(now()->setDate(2026, 12, 27));
        $closed = $this->term('2026-08-10', '2026-12-18', active: false);
        DB::table('audit_logs')->insert(['actor_id' => null, 'action' => 'academic_term.availability_updated', 'subject_type' => $closed->getMorphClass(),
            'subject_id' => $closed->id, 'changes' => '{}', 'created_at' => now(), 'is_synthetic' => false]);
        $this->artisan('internmatch:advance-terms')->assertSuccessful();
        $this->assertFalse((bool) $closed->fresh()->is_active);
    }

    public function test_a_dry_run_changes_nothing(): void
    {
        $this->travelTo(now()->setDate(2027, 1, 5));
        $current = $this->term('2026-08-10', '2026-12-18');
        $this->term('2027-01-02', '2027-05-31', active: true);
        $this->artisan('internmatch:advance-terms --dry-run')->assertSuccessful();
        $this->assertTrue((bool) $current->fresh()->is_active);
        $this->assertDatabaseMissing('audit_logs', ['action' => 'academic_term.closed_automatically']);
    }
}
