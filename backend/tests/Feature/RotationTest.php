<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\TimeLog;
use App\Models\User;
use App\Services\HoursPlan;
use App\Services\ProgressSummary;
use App\Services\Rotation;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Hours plan (every program) and the BSCRIM station rotation with platoons. */
class RotationTest extends TestCase
{
    use LazilyRefreshDatabase;

    private const STATIONS = ['TCJ', 'NBI', 'OPFM', 'DNPRC', 'DNPPO', 'TCCFS', 'UM', 'TCPS'];

    private const PLATOONS = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF'];

    private function placement(string $code, int $hours): array
    {
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-08-10', 'ends_on' => '2026-12-19']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $placement->studentEnrollment->programTerm->program->update(['code' => $code, 'required_ojt_hours' => $hours]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($placement->studentEnrollment->programTerm->program_id);

        return [$placement, $coordinator];
    }

    private function certify(Placement $placement, int $hours): void
    {
        $log = TimeLog::factory()->create(['placement_id' => $placement->id, 'work_date' => '2026-10-01', 'time_in' => '2026-10-01 06:00:00', 'time_out' => '2026-10-01 12:00:00', 'break_minutes' => 0]);
        DB::table('time_logs')->where('id', $log->id)->update(['status' => 'verified', 'credited_minutes' => $hours * 60, 'verified_by' => $placement->supervisor_id, 'verified_at' => now()]);
    }

    private function starts(): array
    {
        // Week 1: ALPHA at TCJ, BRAVO at OPFM, ... GOLF at TCPS; NBI is Vacant.
        return array_combine(self::PLATOONS, ['TCJ', 'OPFM', 'DNPRC', 'DNPPO', 'TCCFS', 'UM', 'TCPS']);
    }

    public function test_generation_moves_each_platoon_one_station_a_week_and_validation_explains_the_fix(): void
    {
        $settings = ['duty_days' => [1, 2, 3, 4, 5, 6]];
        $weeks = Rotation::generate(self::STATIONS, self::PLATOONS, $this->starts(), CarbonImmutable::parse('2026-10-26'), 8);
        $this->assertCount(8, $weeks);
        $this->assertSame(['TCJ', 'NBI'], [$weeks[0]['cells']['ALPHA'], $weeks[1]['cells']['ALPHA']]);
        $this->assertSame('TCJ', $weeks[1]['cells']['GOLF']); // wraps around after TCPS
        $this->assertSame([], Rotation::validate($settings, self::STATIONS, self::PLATOONS, $weeks));
        $this->assertSame('Nov 16-21', Rotation::weekLabel($settings, CarbonImmutable::parse('2026-11-16')));

        // A typo is reported, never fixed.
        $broken = $weeks;
        $station = $broken[3]['cells']['BRAVO']; // week of Nov 16
        $broken[3]['cells']['BRAVO'] = 'TCPD';
        $issues = Rotation::validate($settings, self::STATIONS, self::PLATOONS, $broken);
        // The station that is normally Vacant that week and the one BRAVO left are both empty.
        $this->assertSame("Week Nov 16-21: DNPPO and {$station} have no platoon and TCPD is not a known station.", $issues[0]);
        $this->assertStringContainsString("Cycle 1: BRAVO never goes to {$station}", $issues[1]);

        $twice = $weeks;
        $twice[1]['cells']['ALPHA'] = $twice[1]['cells']['BRAVO'];
        $this->assertStringContainsString('has 2 platoons (ALPHA and BRAVO)', Rotation::validate($settings, self::STATIONS, self::PLATOONS, $twice)[0]);
    }

    public function test_hours_plan_uses_each_batch_settings_and_warns_when_hours_cannot_be_finished(): void
    {
        config(['internmatch.holidays' => []]);
        $this->travelTo(CarbonImmutable::parse('2026-11-02 05:00', 'Asia/Manila')); // a Monday, before duty
        [$crim] = $this->placement('BSCRIM', 540);
        $term = $crim->studentEnrollment->programTerm;
        $term->forceFill(['program_features' => ['schedule' => ['duty_days' => [1, 2, 3, 4, 5, 6], 'hours_per_day' => 6, 'ends_on' => '2026-12-19', 'holidays' => []]]])->save();
        $this->certify($crim, 324);

        $plan = HoursPlan::forEnrollment($crim->studentEnrollment->fresh());
        $this->assertSame('324 of 540 hours - 216 hours left', $plan['progress_text']);
        $this->assertSame(['on_track', 36], [$plan['status'], $plan['duty_days_needed']]);
        $this->assertSame('2026-12-12', $plan['projected_on']); // 6 Monday-Saturday weeks from Nov 2
        $this->assertSame(42, $plan['duty_days_left']);

        // Fewer duty days left than needed: At Risk with a plain warning, and the monitoring flag uses the batch end, not the placement end.
        $this->travelTo(CarbonImmutable::parse('2026-11-23 05:00', 'Asia/Manila'));
        $plan = HoursPlan::forEnrollment($crim->studentEnrollment->fresh());
        $this->assertSame('at_risk', $plan['status']);
        $this->assertStringContainsString('may not finish 540 hours by Dec 19. 36 more duty days are needed; only 24 are left.', $plan['warning']);
        $crim->update(['ends_on' => '2026-11-28']);
        $flag = collect(app(ProgressSummary::class)->forPlacement($crim->fresh())['flags'])->firstWhere('code', 'cannot_finish');
        $this->assertStringContainsString('by Dec 19', $flag['description']);

        // A program without settings keeps Monday-Friday and the daily limit.
        [$bsa] = $this->placement('BSA', 400);
        $settings = HoursPlan::settings($bsa->studentEnrollment->programTerm);
        $this->assertSame([[1, 2, 3, 4, 5], 8.0, false], [$settings['duty_days'], $settings['hours_per_day'], $settings['configured']]);
        $this->certify($bsa, 400);
        $this->assertSame(['completed', 'Completed'], [HoursPlan::forEnrollment($bsa->studentEnrollment->fresh())['status'], HoursPlan::forEnrollment($bsa->studentEnrollment->fresh())['status_label']]);
    }

    public function test_schedule_settings_are_saved_per_batch_and_keep_program_features(): void
    {
        [$crim, $coordinator] = $this->placement('BSCRIM', 540);
        $term = $crim->studentEnrollment->programTerm;
        $body = ['hours_per_day' => 6, 'duty_days' => [6, 1, 2, 3, 4, 5], 'duty_start' => '06:00', 'duty_end' => '12:00', 'starts_on' => '2026-08-10', 'ends_on' => '2026-12-19',
            'holidays' => [], 'um_training' => ['starts_on' => '2026-08-10', 'ends_on' => '2026-10-24', 'counts' => true], 'class_name' => 'SINAGDANGAL', 'class_code' => 'CL 26-01'];
        $this->actingAs($coordinator)->putJson("/api/v1/program-terms/{$term->id}/schedule", [...$body, 'class_code' => '26-01'])->assertUnprocessable()->assertJsonValidationErrors('class_code');
        $this->putJson("/api/v1/program-terms/{$term->id}/schedule", $body)->assertOk()->assertJsonPath('data.duty_days', [1, 2, 3, 4, 5, 6])->assertJsonPath('data.class_code', 'CL 26-01');
        $this->putJson("/api/v1/program-terms/{$term->id}/features", ['report_every_weeks' => 1, 'clearances' => ['drug'], 'rotation_areas' => []])->assertOk();
        $this->assertSame('SINAGDANGAL', HoursPlan::settings($term->fresh())['class_name']);

        // Another program's coordinator cannot change it; programs without rotation get no UM Training or class info.
        [$bsa, $bsaCoordinator] = $this->placement('BSA', 400);
        $this->actingAs($bsaCoordinator)->putJson("/api/v1/program-terms/{$term->id}/schedule", $body)->assertForbidden();
        $bsaTerm = $bsa->studentEnrollment->programTerm;
        $this->putJson("/api/v1/program-terms/{$bsaTerm->id}/schedule", $body)->assertOk()->assertJsonPath('data.um_training', null)->assertJsonPath('data.class_name', null);
    }

    public function test_coordinator_generates_saves_and_extends_the_rotation_and_students_see_their_station(): void
    {
        config(['internmatch.holidays' => []]);
        $this->travelTo(CarbonImmutable::parse('2026-11-04 09:00', 'Asia/Manila')); // Wednesday of week 2
        [$crim, $coordinator] = $this->placement('BSCRIM', 540);
        $term = $crim->studentEnrollment->programTerm;
        $term->forceFill(['program_features' => ['schedule' => ['duty_days' => [1, 2, 3, 4, 5, 6], 'hours_per_day' => 6, 'duty_start' => '06:00', 'duty_end' => '12:00']]])->save();
        $stations = array_map(fn ($c) => ['code' => $c, 'name' => config("internmatch.rotation.station_names.$c"), 'locations' => config("internmatch.rotation.station_locations.$c")], self::STATIONS);
        $base = ['stations' => $stations, 'platoons' => self::PLATOONS];

        $this->actingAs($coordinator)->getJson('/api/v1/rotation')->assertOk()->assertJsonPath('applies', true)->assertJsonPath('weeks', []);
        $preview = $this->postJson("/api/v1/program-terms/{$term->id}/rotation/preview", [...$base, 'starts_on' => '2026-10-26', 'week_count' => 8, 'starts' => $this->starts()])
            ->assertOk()->assertJsonPath('issues', [])->json('weeks');
        $this->assertSame(['NBI'], $preview[0]['vacant']);
        $this->assertSame(0, DB::table('rotation_assignments')->count()); // preview saves nothing

        // An edited cell with a typo is refused with the reason.
        $bad = $preview;
        $bad[0]['cells']['ALPHA'] = 'TCPD';
        $this->putJson("/api/v1/program-terms/{$term->id}/rotation", [...$base, 'mode' => 'replace', 'weeks' => $bad])->assertUnprocessable()->assertJsonValidationErrors('weeks');
        $this->assertSame(0, DB::table('rotation_assignments')->count());

        $saved = $this->putJson("/api/v1/program-terms/{$term->id}/rotation", [...$base, 'mode' => 'replace', 'weeks' => $preview])->assertOk();
        $this->assertSame(56, DB::table('rotation_assignments')->count());
        $this->assertTrue($saved->json('weeks.1.current'));

        // A second cycle is added after the last week.
        $next = $this->postJson("/api/v1/program-terms/{$term->id}/rotation/preview", [...$base, 'starts_on' => '2026-12-21', 'week_count' => 8, 'first_cycle' => 2, 'starts' => $this->starts()])->json('weeks');
        $this->putJson("/api/v1/program-terms/{$term->id}/rotation", [...$base, 'mode' => 'append', 'weeks' => $preview])->assertUnprocessable();
        $this->putJson("/api/v1/program-terms/{$term->id}/rotation", [...$base, 'mode' => 'append', 'weeks' => $next])->assertOk();
        $this->assertSame(112, DB::table('rotation_assignments')->count());

        // Members: platoon and sex. A female intern in a TCJ week sees the Female Dormitory.
        $platoons = collect($this->getJson("/api/v1/rotation?program_term_id={$term->id}")->json('platoons'))->pluck('id', 'name');
        $this->putJson("/api/v1/program-terms/{$term->id}/rotation/members", ['members' => [['enrollment_id' => $crim->student_enrollment_id, 'platoon_id' => $platoons['GOLF'], 'sex' => 'female']]])->assertOk();
        $student = $crim->studentEnrollment->student->user;
        // Week 2 (Nov 2): GOLF moved from TCPS to TCJ.
        $this->actingAs($student)->getJson("/api/v1/placements/{$crim->id}/monitoring")->assertOk()
            ->assertJsonPath('progress.this_week.text', 'This week: Tagum City Jail - Female Dormitory, 6:00 AM - 12:00 PM');

        // A platoon with members cannot be dropped; deleting keeps platoons and members.
        $this->actingAs($coordinator)->putJson("/api/v1/program-terms/{$term->id}/rotation", ['stations' => $stations, 'platoons' => array_slice(self::PLATOONS, 0, 6), 'mode' => 'replace', 'weeks' => []])
            ->assertUnprocessable();
        $this->deleteJson("/api/v1/program-terms/{$term->id}/rotation")->assertOk()->assertJsonPath('weeks', []);
        $this->assertSame($platoons['GOLF'], $crim->studentEnrollment->fresh()->rotation_platoon_id);
    }

    public function test_programs_without_rotation_cannot_use_it(): void
    {
        [$bsa, $coordinator] = $this->placement('BSA', 400);
        $this->actingAs($coordinator)->getJson('/api/v1/rotation')->assertOk()->assertJsonPath('applies', false);
        $this->postJson("/api/v1/program-terms/{$bsa->studentEnrollment->program_term_id}/rotation/preview", ['stations' => [['code' => 'A']], 'platoons' => ['X'], 'starts_on' => '2026-10-26', 'week_count' => 1])
            ->assertUnprocessable();
        $this->actingAs($bsa->studentEnrollment->student->user)->getJson('/api/v1/rotation')->assertForbidden();
        $this->assertNull($this->getJson("/api/v1/placements/{$bsa->id}/monitoring")->json('progress.this_week'));
    }
}
