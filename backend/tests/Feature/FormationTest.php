<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Monday formation at UMTC, 6:00 AM: BSCRIM interns only, never any other program. */
class FormationTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** An active placement in a program with this code, with its supervisor and coordinator. */
    private function placement(string $code): array
    {
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-11-30', 'ends_on' => '2027-01-29']);
        $placement->studentEnrollment->programTerm->program->update(['code' => $code]);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($placement->studentEnrollment->programTerm->program_id);

        return [$placement, $supervisor, $coordinator];
    }

    public function test_only_bscrim_interns_have_monday_formation_and_the_coordinator_records_attendance(): void
    {
        $this->travelTo(now('Asia/Manila')->setDate(2026, 12, 15)->setTime(9, 0)); // Tuesday
        [$crim, $crimSupervisor, $crimCoordinator] = $this->placement('BSCRIM');
        [$bsa, , $bsaCoordinator] = $this->placement('BSA');
        $crimStudent = $crim->studentEnrollment->student->user;

        // Pages: BSCRIM shows the rule and the next Monday; BSA shows nothing.
        $block = $this->actingAs($crimStudent)->getJson("/api/v1/placements/{$crim->id}/monitoring")->assertOk()->json('formation');
        $this->assertSame(['Monday', '6:00 AM', 'UM Tagum College (UMTC)', '2026-12-21'], [$block['day'], $block['time'], $block['place'], $block['next_on']]);
        $this->assertNull($this->actingAs($bsa->studentEnrollment->student->user)->getJson("/api/v1/placements/{$bsa->id}/monitoring")->assertOk()->json('formation'));
        $this->assertSame('6:00 AM', $this->actingAs($crimSupervisor)->getJson("/api/v1/placements/{$crim->id}/monitoring")->assertOk()->json('formation.time'));

        // The BSA coordinator has no formation; the BSCRIM coordinator sees only the BSCRIM intern for last Monday.
        $this->actingAs($bsaCoordinator)->getJson('/api/v1/formation')->assertOk()->assertJsonPath('applies', false);
        $list = $this->actingAs($crimCoordinator)->getJson('/api/v1/formation')->assertOk()->assertJsonPath('applies', true)->assertJsonPath('date', '2026-12-14');
        $this->assertSame([$crim->student_enrollment_id], array_column($list->json('students'), 'enrollment_id'));

        // Only Mondays, not in the future, only BSCRIM interns deployed that day.
        $this->postJson('/api/v1/formation', ['date' => '2026-12-15', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'present']]])->assertUnprocessable()->assertJsonValidationErrors('date');
        $this->postJson('/api/v1/formation', ['date' => '2026-12-21', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'present']]])->assertUnprocessable()->assertJsonValidationErrors('date');
        $this->postJson('/api/v1/formation', ['date' => '2026-12-14', 'records' => [['enrollment_id' => $bsa->student_enrollment_id, 'status' => 'present']]])->assertUnprocessable()->assertJsonValidationErrors('records');
        $this->postJson('/api/v1/formation', ['date' => '2026-11-23', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'present']]])->assertUnprocessable(); // before deployment

        // Absent: saved, and the student is told once. Changing it to Late keeps one row.
        $this->postJson('/api/v1/formation', ['date' => '2026-12-14', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'absent', 'note' => 'No text sent']]])->assertOk();
        $this->assertSame(1, DB::table('notifications')->where('notifiable_id', $crimStudent->id)->where('data', 'like', '%Absent at Monday formation%')->count());
        $this->postJson('/api/v1/formation', ['date' => '2026-12-14', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'late']]])->assertOk();
        $this->assertSame(1, DB::table('formation_attendances')->count());
        $this->assertSame('late', $this->getJson('/api/v1/formation?date=2026-12-14')->json('students.0.status'));
        $this->assertSame(1, $this->actingAs($crimStudent)->getJson("/api/v1/placements/{$crim->id}/monitoring")->json('formation.counts.late'));

        // Other roles cannot record it.
        $this->actingAs($crimSupervisor)->postJson('/api/v1/formation', ['date' => '2026-12-14', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'present']]])->assertForbidden();
        $this->actingAs($bsaCoordinator)->postJson('/api/v1/formation', ['date' => '2026-12-14', 'records' => [['enrollment_id' => $crim->student_enrollment_id, 'status' => 'present']]])->assertForbidden();
        $this->actingAs($crimStudent)->getJson('/api/v1/formation')->assertForbidden();
    }

    public function test_the_day_before_formation_bscrim_interns_are_reminded_and_others_are_not(): void
    {
        $this->travelTo(now('Asia/Manila')->setDate(2026, 12, 13)->setTime(7, 0)); // Sunday
        [$crim, $crimSupervisor] = $this->placement('BSCRIM');
        [$bsa, $bsaSupervisor] = $this->placement('BSA');
        Artisan::call('internmatch:send-reminders');
        Artisan::call('internmatch:send-reminders'); // sent once only
        $count = fn (User $user, string $text) => DB::table('notifications')->where('notifiable_id', $user->id)->where('data', 'like', "%$text%")->count();
        $this->assertSame(1, $count($crim->studentEnrollment->student->user, 'Formation tomorrow'));
        $this->assertSame(1, $count($crimSupervisor, 'Monday formation for your intern'));
        $this->assertSame(0, $count($bsa->studentEnrollment->student->user, 'ormation'));
        $this->assertSame(0, $count($bsaSupervisor, 'ormation'));
    }
}
