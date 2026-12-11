<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\ProgramTermRequirement;
use App\Models\User;
use App\Services\ReportBuilder;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Reminders for every program (bell only, once per item) and the OJT terminal report. */
class RemindersAndTerminalReportTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function keys(User $user): array
    {
        return DB::table('notifications')->where('notifiable_id', $user->id)->pluck('data')
            ->map(fn ($data) => explode(':', json_decode($data, true)['reminder_key'] ?? '')[0])->sort()->values()->all();
    }

    public function test_students_and_supervisors_are_reminded_once_per_item(): void
    {
        // Tuesday Dec 8, 2026, 07:00 in Manila.
        $this->travelTo(now('Asia/Manila')->setDate(2026, 12, 8)->setTime(7, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-11-30', 'ends_on' => '2026-12-18']);
        $placement->studentEnrollment->programTerm->academicTerm->update(['ends_on' => '2026-12-14']);
        $student = $placement->studentEnrollment->student->user;
        $requirement = ProgramTermRequirement::factory()->create(['program_term_id' => $placement->studentEnrollment->program_term_id, 'due_at' => '2026-12-09 09:00:00']);
        DB::table('monitoring_visits')->insert(['placement_id' => $placement->id, 'kind' => 'meeting', 'held_on' => '2026-12-09', 'mode' => 'online', 'created_at' => now(), 'updated_at' => now()]);

        $this->artisan('internmatch:send-reminders --dry-run')->assertSuccessful();
        $this->assertSame(0, DB::table('notifications')->count());

        $this->artisan('internmatch:send-reminders')->assertSuccessful();
        // No hours since Nov 30, a requirement due tomorrow, a meeting tomorrow, the company evaluation before Dec 14.
        $this->assertSame(['dtr', 'hte-eval', 'req', 'visit'], $this->keys($student));
        $this->assertSame(['eval'], $this->keys($supervisor));
        $this->assertSame('/student/requirements', collect(DB::table('notifications')->where('notifiable_id', $student->id)->pluck('data'))
            ->map(fn ($d) => json_decode($d, true))->firstWhere('reminder_key', 'req:'.$requirement->id.':'.$placement->student_enrollment_id)['url']);

        // Running again the same day sends nothing new; reminders never go to someone else.
        $before = DB::table('notifications')->count();
        $this->artisan('internmatch:send-reminders')->assertSuccessful();
        $this->assertSame($before, DB::table('notifications')->count());
        $this->assertSame(0, DB::table('notifications')->whereNotIn('notifiable_id', [$student->id, $supervisor->id])->count());

        config(['internmatch.reminders_enabled' => false]);
        DB::table('notifications')->delete();
        $this->artisan('internmatch:send-reminders')->assertSuccessful();
        $this->assertSame(0, DB::table('notifications')->count());
    }

    public function test_terminal_report_lists_each_student_with_hours_outcome_and_evaluations(): void
    {
        $placement = Placement::factory()->create(['status' => 'completed', 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => '2026-08-10', 'ends_on' => '2026-11-20', 'completed_at' => '2026-11-20 10:00:00']);
        $term = $placement->studentEnrollment->programTerm;
        $report = app(ReportBuilder::class)->build($term, 'terminal', true);
        $this->assertSame('student_number', $report['columns'][0]);
        $row = array_combine(array_slice($report['columns'], 0, 13), array_slice($report['rows'][0], 0, 13));
        $this->assertSame($placement->hostEstablishment->name, $row['host']);
        $this->assertSame('completed', $row['outcome']);
        $this->assertSame('no', $row['company_evaluated_by_intern']);
        $this->assertNull($row['supervisor_rating_of_5']);
        $this->assertContains('terminal', ReportBuilder::KINDS);
    }
}
