<?php

namespace Tests\Feature;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\OfficialEvaluations;
use Tests\TestCase;

/** Internship Progress: one row per student, the next step, starting and completing several, reminding supervisors. */
class InternshipProgressTest extends TestCase
{
    use LazilyRefreshDatabase;
    use OfficialEvaluations;

    private ProgramTerm $term;

    private User $coordinator;

    private User $supervisor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 9, 19)->setTime(12, 0));
        $this->term = ProgramTerm::factory()->create();
        $this->term->program->update(['required_ojt_hours' => 8]);
        $this->coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->coordinator->programs()->attach($this->term->program_id);
        $this->supervisor = User::factory()->withRole(Role::Supervisor)->create();
    }

    private function enrollment(string $name, ?ProgramTerm $term = null): StudentEnrollment
    {
        $enrollment = StudentEnrollment::factory()->create(['program_term_id' => ($term ?? $this->term)->id]);
        $enrollment->student->user->update(['name' => $name]);

        return $enrollment;
    }

    private function place(StudentEnrollment|string $who, string $status = 'active', array $with = []): Placement
    {
        $enrollment = is_string($who) ? $this->enrollment($who) : $who;

        return Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'status' => $status, 'supervisor_id' => $this->supervisor->id,
            'starts_on' => '2026-09-01', 'ends_on' => '2026-09-30', 'completed_at' => in_array($status, ['completed', 'incomplete'], true) ? now() : null, ...$with]);
    }

    private function log(Placement $placement, string $status = 'verified', string $day = '2026-09-18'): TimeLog
    {
        $log = TimeLog::factory()->create(['placement_id' => $placement->id, 'work_date' => $day, 'time_in' => "$day 00:00:00", 'time_out' => "$day 09:00:00"]);
        DB::table('time_logs')->where('id', $log->id)->update(['status' => $status,
            ...($status === 'verified' ? ['credited_minutes' => 480, 'verified_by' => $this->supervisor->id, 'verified_at' => now()] : [])]);

        return $log;
    }

    private function page(string $query = '', ?User $as = null)
    {
        return $this->actingAs($as ?? $this->coordinator)->getJson('/api/v1/internship-progress'.$query)->assertOk();
    }

    /** @return array{code: string, who: string, text: string} */
    private function step(Placement $placement): array
    {
        return collect($this->page()->json('data'))->firstWhere('enrollment_id', $placement->student_enrollment_id)['step'];
    }

    public function test_a_student_with_many_stations_is_listed_once_with_every_station(): void
    {
        $enrollment = $this->enrollment('Ana Sample');
        $this->place($enrollment, 'completed', ['starts_on' => '2026-08-01', 'ends_on' => '2026-08-10', 'certified_minutes' => 60]);
        $this->place($enrollment, 'completed', ['starts_on' => '2026-08-11', 'ends_on' => '2026-08-31', 'certified_minutes' => 60]);
        $current = $this->place($enrollment);
        $this->place($enrollment, 'cancelled');
        $page = $this->page()->assertJsonCount(1, 'data')->assertJsonPath('counts.all', 1)->assertJsonPath('data.0.main_id', $current->id)->assertJsonCount(3, 'data.0.placements');
        $this->assertSame(['2026-08-01', '2026-08-11', '2026-09-01'], array_column($page->json('data.0.placements'), 'starts_on'));
        $this->assertSame('ongoing', $page->json('data.0.step.code'));
        // Found by an earlier station too.
        $first = Placement::find($page->json('data.0.placements.0.id'));
        $first->hostEstablishment->update(['name' => 'Sample First Station']);
        $this->page('?search=First+Station')->assertJsonCount(1, 'data')->assertJsonPath('data.0.main_id', $current->id);
        $this->page('?search=Nobody')->assertJsonCount(0, 'data');
    }

    public function test_the_next_step_follows_the_internship_to_the_end(): void
    {
        $placement = $this->place('Ana Sample', 'approved', ['starts_on' => '2026-09-25']);
        $this->assertSame(['not_yet', 'none'], [$this->step($placement)['code'], $this->step($placement)['who']]);
        $placement->update(['starts_on' => '2026-09-01', 'supervisor_id' => null]);
        $this->assertSame(['blocked', 'you', 'Assign a supervisor'], array_values(array_intersect_key($this->step($placement), array_flip(['code', 'who', 'text']))));
        $placement->update(['supervisor_id' => $this->supervisor->id]);
        $this->assertSame('start', $this->step($placement)['code']);
        $this->postJson("/api/v1/placements/{$placement->id}/start")->assertOk();
        $this->assertSame('ongoing', $this->step($placement)['code']);

        $log = $this->log($placement);
        $pending = $this->log($placement, 'pending', '2026-09-17');
        $this->assertSame(['attendance', 'supervisor'], [$this->step($placement)['code'], $this->step($placement)['who']]);
        DB::table('time_logs')->where('id', $pending->id)->update(['status' => 'disputed']);
        $this->assertSame(['disputed', 'you'], [$this->step($placement)['code'], $this->step($placement)['who']]);
        // A rejected record does not count and does not stop the end.
        DB::table('time_logs')->where('id', $pending->id)->update(['status' => 'flagged']);
        $this->assertSame(['evaluation', 'supervisor'], [$this->step($placement)['code'], $this->step($placement)['who']]);
        $this->submitOfficialEvaluations($placement);
        $this->assertSame('finish', $this->step($placement)['code']);
        $this->postJson("/api/v1/placements/{$placement->id}/finish")->assertOk()->assertJsonPath('data.status', 'completed')->assertJsonPath('data.certified_minutes', 480);
        $this->assertSame('done', $this->step($placement)['code']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'placement.hours_certified', 'subject_id' => $placement->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'placement.completed', 'subject_id' => $placement->id]);
        $this->assertSame(480, $log->fresh()->credited_minutes);
    }

    public function test_a_period_that_ended_with_too_few_hours_says_so(): void
    {
        $this->term->program->update(['required_ojt_hours' => 40]);
        $placement = $this->place('Ana Sample', 'active', ['ends_on' => '2026-09-18']);
        $this->log($placement);
        $this->assertSame(['short', 'you'], [$this->step($placement)['code'], $this->step($placement)['who']]);
        $this->assertStringContainsString('32 hours short', $this->step($placement)['text']);
        $waiting = $this->log($placement, 'pending', '2026-09-17');
        $this->assertSame('Approve 1 attendance record. 32 hours short', $this->step($placement)['text']);
        DB::table('time_logs')->where('id', $waiting->id)->update(['status' => 'returned']);
        $this->assertSame(['correct', 'student'], [$this->step($placement)['code'], $this->step($placement)['who']]);
    }

    public function test_the_ready_lists_hold_exactly_the_students_the_server_accepts(): void
    {
        $ready = $this->place('Ana Sample', 'approved');
        $later = $this->place('Bea Sample', 'approved', ['starts_on' => '2026-09-25']);
        $done = $this->place('Cora Sample');
        $this->log($done);
        $this->submitOfficialEvaluations($done);
        $unfinished = $this->place('Dina Sample');
        $this->log($unfinished);
        $page = $this->page();
        $this->assertSame([$ready->id], array_column($page->json('ready.start'), 'placement_id'));
        $this->assertSame([$done->id], array_column($page->json('ready.finish'), 'placement_id'));
        $this->assertSame('8', $page->json('ready.finish.0.hours'));
        $this->assertSame(['Ana Sample', 'Cora Sample'], array_column($this->page('?show=you')->json('data'), 'student'));
        $this->assertSame(2, $page->json('counts.you'));

        $this->postJson("/api/v1/placements/{$ready->id}/start")->assertOk();
        $this->postJson("/api/v1/placements/{$later->id}/start")->assertUnprocessable();
        $this->postJson("/api/v1/placements/{$done->id}/finish")->assertOk();
        // Refused at the second half: the certified hours are taken back too.
        $this->postJson("/api/v1/placements/{$unfinished->id}/finish")->assertUnprocessable();
        $this->assertNull($unfinished->fresh()->hours_certified_at);
        $this->assertSame('active', $unfinished->fresh()->status->value);
        $this->assertDatabaseMissing('audit_logs', ['action' => 'placement.hours_certified', 'subject_id' => $unfinished->id]);
        $this->page()->assertJsonCount(0, 'ready.start')->assertJsonCount(0, 'ready.finish');
    }

    public function test_the_records_window_shows_what_is_still_needed_to_the_coordinator_only(): void
    {
        $placement = $this->place('Ana Sample');
        $url = "/api/v1/placements/{$placement->id}/monitoring";
        $this->actingAs($this->coordinator)->getJson($url)->assertOk()->assertJsonPath('finish', null);
        $this->log($placement);
        $this->log($placement, 'pending', '2026-09-17');
        $this->getJson($url)->assertOk()->assertJsonPath('finish.hours', ['done' => true, 'minutes' => 480, 'required' => 8])
            ->assertJsonPath('finish.attendance.done', false)->assertJsonPath('finish.attendance.pending', 1)
            ->assertJsonPath('finish.documents.done', true)->assertJsonPath('finish.supervisor_evaluation.done', false)
            ->assertJsonPath('finish.student_evaluation.done', false)->assertJsonPath('finish.certified', false);
        $this->supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $this->actingAs($this->supervisor)->getJson($url)->assertOk()->assertJsonPath('finish', null);
    }

    public function test_one_press_reminds_each_supervisor_with_waiting_work_once_a_day(): void
    {
        $gone = User::factory()->withRole(Role::Supervisor)->create();
        $idle = User::factory()->withRole(Role::Supervisor)->create();
        foreach (['Ana Sample', 'Bea Sample'] as $name) {
            $placement = $this->place($name);
            $this->log($placement);
            $this->log($placement, 'pending', '2026-09-17');
        }
        $this->log($this->place('Cora Sample', 'active', ['supervisor_id' => $gone->id]), 'pending');
        $this->place('Dina Sample', 'active', ['supervisor_id' => $idle->id]);
        DB::table('users')->where('id', $gone->id)->update(['status' => collect(AccountStatus::cases())->first(fn ($s) => $s !== AccountStatus::Active)->value]);
        $url = '/api/v1/internship-progress/remind-supervisors';

        $this->page()->assertJsonPath('remind', ['supervisors' => 1, 'records' => 2, 'evaluations' => 2, 'reminded_today' => 0]);
        $this->assertSame(0, $this->supervisor->notifications()->count(), 'Opening the page sends nothing.');
        $this->postJson($url)->assertOk()->assertJson(['sent' => 1]);
        $this->postJson($url)->assertOk()->assertJson(['sent' => 0]);
        $this->assertSame([1, 0, 0], [$this->supervisor->notifications()->count(), $gone->notifications()->count(), $idle->notifications()->count()]);
        $text = json_encode($this->supervisor->notifications()->first()->data);
        $this->assertStringContainsString('2 attendance records to approve and 2 evaluations to submit for Ana Sample and Bea Sample', $text);
        $this->page()->assertJsonPath('remind.supervisors', 0)->assertJsonPath('remind.reminded_today', 1);
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'supervisors.reminded')->count());

        $this->travel(1)->days();
        $this->actingAs($this->coordinator)->postJson($url)->assertOk()->assertJson(['sent' => 1]);
    }

    public function test_only_the_programs_coordinator_sees_and_acts(): void
    {
        $placement = $this->place('Ana Sample');
        $this->log($placement, 'pending');
        foreach ([$placement->studentEnrollment->student->user, $this->supervisor, User::factory()->withRole(Role::Dean)->create()] as $user) {
            $this->actingAs($user)->getJson('/api/v1/internship-progress')->assertForbidden();
            $this->postJson('/api/v1/internship-progress/remind-supervisors')->assertForbidden();
            $this->postJson("/api/v1/placements/{$placement->id}/finish")->assertForbidden();
        }
        $other = User::factory()->withRole(Role::Coordinator)->create();
        $other->programs()->attach(Program::factory()->create()->id);
        $this->page('', $other)->assertJsonCount(0, 'data')->assertJsonPath('counts.all', 0)->assertJsonPath('remind.supervisors', 0);
        $this->postJson('/api/v1/internship-progress/remind-supervisors')->assertOk()->assertJson(['sent' => 0]);
        $this->postJson("/api/v1/placements/{$placement->id}/finish")->assertNotFound();
        $this->assertSame(0, $this->supervisor->notifications()->count());
    }

    public function test_real_mode_never_counts_test_records(): void
    {
        $term = ProgramTerm::factory()->create(['program_id' => $this->term->program_id, 'academic_term_id' => AcademicTerm::factory()->create()->id]);
        $placement = $this->place($this->enrollment('Test Sample', $term));
        $this->log($placement, 'pending');
        DB::table('academic_terms')->where('id', $term->academic_term_id)->update(['is_synthetic' => true]);
        DB::table('placements')->where('id', $placement->id)->update(['is_synthetic' => true]);
        $this->page()->assertJsonPath('counts.all', 0)->assertJsonPath('remind.supervisors', 0);
        $this->postJson('/api/v1/internship-progress/remind-supervisors')->assertOk()->assertJson(['sent' => 0]);
        $this->page('?include_synthetic=1')->assertJsonPath('counts.all', 1)->assertJsonPath('remind.supervisors', 1);
    }

    public function test_history_only_shows_and_offers_no_actions(): void
    {
        $placement = $this->place('Ana Sample');
        $this->log($placement);
        $this->submitOfficialEvaluations($placement);
        DB::table('academic_terms')->where('id', $this->term->academic_term_id)->update(['is_active' => false]);
        $this->page()->assertJsonPath('counts.all', 0);
        $this->page('?period=history')->assertJsonPath('counts.all', 1)->assertJsonPath('ready', ['start' => [], 'finish' => []])->assertJsonPath('remind', null);
    }

    public function test_more_students_do_not_mean_more_queries_and_pages_hold_thirty(): void
    {
        $opportunity = Opportunity::factory()->create(['academic_term_id' => $this->term->academic_term_id]);
        $add = function (int $n) use ($opportunity) {
            for ($i = 0; $i < $n; $i++) {
                $this->log($this->place('Sample '.uniqid(), 'active', ['opportunity_id' => $opportunity->id]), 'pending');
            }
        };
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->page('?search=Sample');
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $add(3);
        $count();
        $few = $count();
        $add(29);
        $many = $count();
        // The progress of the 30 rows shown is still read per row; the steps and lists for everyone are not.
        $this->assertLessThanOrEqual($few + 27 * 8, $many);
        $this->page()->assertJsonCount(30, 'data')->assertJsonPath('last_page', 2)->assertJsonPath('counts.all', 32);
        $this->page('?page=2')->assertJsonCount(2, 'data');
        DB::enableQueryLog();
        DB::flushQueryLog();
        $this->page('?page=2');
        $this->assertLessThan($few + 10, count(DB::getQueryLog()), 'Two rows shown out of 32 cost about the same as three out of three.');
    }
}
