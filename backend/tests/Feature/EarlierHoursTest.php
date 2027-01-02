<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Services\EarlierHours;
use App\Services\HoursPlan;
use App\Services\InternshipSteps;
use App\Services\PlacementCompletion;
use App\Services\PlacementReadiness;
use App\Services\ProgressSummary;
use App\Services\ReportBuilder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** A practicum over two semesters: the hours of the earlier semester count toward the required hours. */
class EarlierHoursTest extends TestCase
{
    use LazilyRefreshDatabase;

    private ProgramTerm $first;

    private ProgramTerm $second;

    private Student $student;

    private User $supervisor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 5, 20)->setTime(12, 0));
        $this->first = ProgramTerm::factory()->create();
        $this->first->program->update(['required_ojt_hours' => 16]);
        $this->first->academicTerm->update(['starts_on' => '2025-08-01', 'ends_on' => '2025-12-31']);
        $later = AcademicTerm::factory()->create(['starts_on' => '2026-01-01', 'ends_on' => '2026-05-31']);
        $this->second = ProgramTerm::factory()->create(['program_id' => $this->first->program_id, 'academic_term_id' => $later->id]);
        $this->supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $this->student = Student::factory()->create();
    }

    private function semester(ProgramTerm $term, string $day, int $hours, string $status = 'completed'): Placement
    {
        $enrollment = StudentEnrollment::factory()->create(['student_id' => $this->student->id, 'program_term_id' => $term->id]);
        $done = in_array($status, ['completed', 'incomplete'], true);
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'status' => $status, 'supervisor_id' => $this->supervisor->id,
            'starts_on' => $day, 'ends_on' => $day, 'completed_at' => $done ? now() : null, 'certified_minutes' => $done ? $hours * 60 : null]);
        $log = TimeLog::factory()->create(['placement_id' => $placement->id, 'work_date' => $day, 'time_in' => "$day 00:00:00", 'time_out' => "$day 12:00:00"]);
        DB::table('time_logs')->where('id', $log->id)->update(['status' => 'verified', 'credited_minutes' => $hours * 60, 'verified_by' => $this->supervisor->id, 'verified_at' => now()]);

        return $placement;
    }

    public function test_the_second_semester_adds_the_first_and_the_first_stays_as_it_was(): void
    {
        $a = $this->semester($this->first, '2025-09-01', 8);
        $b = $this->semester($this->second, '2026-02-02', 8);
        [$one, $two] = [$a->student_enrollment_id, $b->student_enrollment_id];

        $this->assertSame([$two => 480], EarlierHours::minutesForMany([$one, $two]));
        $this->assertSame([$one => 480, $two => 960], PlacementReadiness::certifiedMinutes([$one, $two]));
        $this->assertSame([480, 960], [HoursPlan::renderedMinutes($a->studentEnrollment), HoursPlan::renderedMinutes($b->studentEnrollment)]);
        $this->assertSame([480, 960], [app(ProgressSummary::class)->forPlacement($a)['completed_minutes'], app(ProgressSummary::class)->forPlacement($b)['completed_minutes']]);
        $steps = InternshipSteps::for(StudentEnrollment::with(['placements', 'programTerm.program'])->whereIn('id', [$one, $two])->get());
        $this->assertSame([480, 960], [$steps[$one]['minutes'], $steps[$two]['minutes']]);
        $hours = fn (ProgramTerm $term) => array_combine(...(fn ($r) => [$r['columns'], $r['rows'][0]])(app(ReportBuilder::class)->build($term, 'progress')));
        $this->assertEquals([8, 8], [$hours($this->first)['certified_hours'], $hours($this->first)['remaining_hours']]);
        $this->assertEquals([16, 0], [$hours($this->second)['certified_hours'], $hours($this->second)['remaining_hours']]);
        // Both checks before a new placement see that nothing is left to do.
        $reasons = app(PlacementReadiness::class)->reasonsForMany(new Collection([$b->studentEnrollment]))[$two];
        $this->assertContains('The required internship hours are already completed for this enrollment.', $reasons);
    }

    public function test_the_student_history_shows_the_total_and_where_it_came_from(): void
    {
        $a = $this->semester($this->first, '2025-09-01', 8);
        $b = $this->semester($this->second, '2026-02-02', 8);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($this->first->program_id);
        $rows = collect($this->actingAs($coordinator)->getJson("/api/v1/coordinator-students/{$b->student_enrollment_id}/history")->assertOk()->json('enrollments'))->keyBy('id');
        $this->assertEquals([8, 0], [$rows[$a->student_enrollment_id]['hours_total'], $rows[$a->student_enrollment_id]['hours_before']]);
        $this->assertEquals([16, 8], [$rows[$b->student_enrollment_id]['hours_total'], $rows[$b->student_enrollment_id]['hours_before']]);
    }

    public function test_an_internship_that_ended_early_owes_only_what_both_semesters_leave(): void
    {
        $this->semester($this->first, '2025-09-01', 8);
        $b = $this->semester($this->second, '2026-02-02', 6, 'active');
        $admin = User::factory()->withRole(Role::Admin)->create();
        PlacementCompletion::endIncomplete($admin, $b->id, 'The company closed.');
        $audit = json_decode(DB::table('audit_logs')->where('action', 'placement.ended_incomplete')->value('changes'), true);
        $this->assertSame(120, $audit['remaining_minutes']);
    }

    public function test_a_finished_practicum_another_program_and_test_records_do_not_carry_over(): void
    {
        $a = $this->semester($this->first, '2025-09-01', 16);
        $b = $this->semester($this->second, '2026-02-02', 4);
        // The first semester already completed the whole internship: the next one starts from zero.
        $this->assertSame(0, EarlierHours::minutes($b->student_enrollment_id));
        DB::table('time_logs')->where('placement_id', $a->id)->update(['credited_minutes' => 480]);
        $this->assertSame(480, EarlierHours::minutes($b->student_enrollment_id));
        // A test record never adds to a real one.
        DB::table('student_enrollments')->where('id', $a->student_enrollment_id)->update(['is_synthetic' => true]);
        $this->assertSame(0, EarlierHours::minutes($b->student_enrollment_id));
        DB::table('student_enrollments')->where('id', $a->student_enrollment_id)->update(['is_synthetic' => false]);
        // Neither do hours not yet verified, nor another program's.
        DB::table('time_logs')->where('placement_id', $a->id)->update(['status' => 'pending', 'credited_minutes' => null, 'verified_by' => null, 'verified_at' => null]);
        $this->assertSame(0, EarlierHours::minutes($b->student_enrollment_id));
        $other = ProgramTerm::factory()->create();
        $other->academicTerm->update(['starts_on' => '2025-06-01', 'ends_on' => '2025-07-31']);
        $this->semester($other, '2025-07-01', 8);
        $this->assertSame(0, EarlierHours::minutes($b->student_enrollment_id));
    }
}
