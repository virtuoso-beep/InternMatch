<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Support\AcademicCalendar;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

/**
 * Semesters and batches are strictly separate per environment: Test data switch on shows and manages only test
 * semesters, switch off only real ones. Host establishments (HTE) are shared and stay visible in both.
 */
class SemesterSeparationTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function setUpWorlds(): array
    {
        $program = Program::factory()->create(['code' => 'BSA', 'name' => 'BS Accountancy', 'required_ojt_hours' => 400]);
        $real = AcademicTerm::factory()->create(['code' => 'REAL-1', 'name' => 'First Semester', 'academic_year' => '2026-2027', 'is_active' => true, 'starts_on' => now()->subMonth(), 'ends_on' => now()->addMonths(3)]);
        $test = AcademicTerm::factory()->create(['code' => 'TEST-1', 'name' => 'First Semester', 'academic_year' => '2026-2027', 'is_active' => true, 'starts_on' => now()->subMonth(), 'ends_on' => now()->addMonths(3)]);
        $test->forceFill(['is_synthetic' => true])->save();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);

        return [$program, $real, $test, $coordinator];
    }

    private function enroll(Program $program, AcademicTerm $term, bool $test, string $number): StudentEnrollment
    {
        $user = User::factory()->withRole(Role::Student)->create(['is_synthetic' => $test]);
        $student = (new Student(['user_id' => $user->id, 'student_number' => $number]))->forceFill(['is_synthetic' => $test]);
        $student->save();
        $batch = ProgramTerm::firstOrCreate(['program_id' => $program->id, 'academic_term_id' => $term->id], ['required_minutes' => 24000]);
        $enrollment = (new StudentEnrollment(['student_id' => $student->id, 'program_term_id' => $batch->id, 'required_minutes' => 24000, 'status' => 'enrolled', 'enrolled_on' => now()->toDateString()]))
            ->forceFill(['is_synthetic' => $test]);
        $enrollment->save();

        return $enrollment;
    }

    public function test_each_environment_lists_only_its_own_semesters(): void
    {
        [, $real, $test, $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);

        $off = collect($this->getJson('/api/v1/batches')->assertOk()->json('data'))->pluck('id');
        $on = collect($this->getJson('/api/v1/batches?include_synthetic=1')->assertOk()->json('data'))->pluck('id');

        $this->assertTrue($off->contains($real->id));
        $this->assertFalse($off->contains($test->id));
        $this->assertTrue($on->contains($test->id));
        $this->assertFalse($on->contains($real->id));
    }

    public function test_a_new_batch_takes_the_environment_of_its_semester(): void
    {
        [$program, $real, $test] = $this->setUpWorlds();

        $this->assertFalse((bool) ProgramTerm::create(['program_id' => $program->id, 'academic_term_id' => $real->id, 'required_minutes' => 1])->is_synthetic);
        $this->assertTrue((bool) ProgramTerm::create(['program_id' => $program->id, 'academic_term_id' => $test->id, 'required_minutes' => 1])->fresh()->is_synthetic);
    }

    public function test_a_semester_added_with_the_switch_on_is_a_test_semester_and_stays_out_of_real_data(): void
    {
        [, , , $coordinator] = $this->setUpWorlds();
        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin);

        $id = $this->postJson('/api/v1/academic-terms?include_synthetic=1', ['code' => 'TEST-2', 'academic_year' => '2027-2028', 'name' => 'First Semester',
            'starts_on' => '2027-08-10', 'ends_on' => '2027-12-18', 'include_synthetic' => true])->assertCreated()->json('data.id');

        $this->assertTrue((bool) AcademicTerm::findOrFail($id)->is_synthetic);
        $this->actingAs($coordinator);
        $this->assertFalse(collect($this->getJson('/api/v1/batches')->json('data'))->pluck('id')->contains($id));
    }

    public function test_student_lists_follow_the_switch_strictly(): void
    {
        [$program, $real, $test, $coordinator] = $this->setUpWorlds();
        $realStudent = $this->enroll($program, $real, false, '100001');
        $testStudent = $this->enroll($program, $test, true, '100002');
        $this->actingAs($coordinator);

        $off = collect($this->getJson('/api/v1/dashboard')->assertOk()->json('stats'));
        $on = collect($this->getJson('/api/v1/dashboard?include_synthetic=1')->assertOk()->json('stats'));
        $count = fn ($stats) => (int) $stats->firstWhere('label', 'Enrollment records')['value'];

        $this->assertSame(1, $count($off));
        $this->assertSame(1, $count($on));
        $this->assertNotSame($realStudent->id, $testStudent->id);
    }

    public function test_a_test_student_cannot_be_put_into_a_real_semester_or_the_reverse(): void
    {
        [$program, $real, $test] = $this->setUpWorlds();
        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin);
        $testUser = User::factory()->withRole(Role::Student)->create(['is_synthetic' => true]);
        $realUser = User::factory()->withRole(Role::Student)->create();
        $body = fn ($user, $term) => ['user_id' => $user->id, 'student_number' => (string) random_int(200000, 299999), 'program_id' => $program->id,
            'academic_term_id' => $term->id, 'year_level' => 4, 'enrolled_on' => now()->toDateString()];

        $this->postJson('/api/v1/enrollments?include_synthetic=1', $body($testUser, $real))->assertStatus(422);
        $this->postJson('/api/v1/enrollments', $body($realUser, $test))->assertStatus(422);
        $this->postJson('/api/v1/enrollments', $body($realUser, $real))->assertCreated();
        $this->assertSame(0, StudentEnrollment::whereHas('programTerm', fn ($q) => $q->where('academic_term_id', $real->id))->where('is_synthetic', true)->count());
    }

    public function test_host_establishments_stay_shared_across_both_environments(): void
    {
        $this->setUpWorlds();
        $host = HostEstablishment::factory()->create(['name' => 'Shared Host']);
        $this->actingAs(User::factory()->withRole(Role::Admin)->create());

        $off = collect($this->getJson('/api/v1/placement-reference')->assertOk()->json('hosts'))->pluck('id');
        $on = collect($this->getJson('/api/v1/placement-reference?include_synthetic=1')->assertOk()->json('hosts'))->pluck('id');

        $this->assertTrue($off->contains($host->id));
        $this->assertTrue($on->contains($host->id));
        $this->assertFalse((bool) $host->fresh()->is_synthetic);
    }

    public function test_coordinator_adds_an_old_semester_with_batches_and_duplicates_and_bad_dates_are_refused(): void
    {
        [$program, , , $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);
        $old = ['academic_year' => '2018-2019', 'semester' => '1st', 'starts_on' => '2018-08-13', 'ends_on' => '2018-12-14', 'program_ids' => [$program->id]];

        $id = $this->postJson('/api/v1/semesters', $old)->assertCreated()->json('data.id');
        $term = AcademicTerm::findOrFail($id);
        $this->assertFalse((bool) $term->is_synthetic);
        $this->assertFalse((bool) $term->is_active);
        $this->assertTrue(ProgramTerm::where('academic_term_id', $id)->where('program_id', $program->id)->exists());

        $this->postJson('/api/v1/semesters', $old)->assertStatus(422)->assertJsonValidationErrors('semester');
        $this->postJson('/api/v1/semesters', ['academic_year' => '2019-2021', 'semester' => '2nd', 'starts_on' => '2020-01-06', 'ends_on' => '2020-05-15'])->assertJsonValidationErrors('academic_year');
        $this->postJson('/api/v1/semesters', ['academic_year' => '2019-2020', 'semester' => '2nd', 'starts_on' => '2020-05-15', 'ends_on' => '2020-01-06'])->assertJsonValidationErrors('ends_on');
        // The same semester may exist once in Test data too: environments never block each other.
        $this->postJson('/api/v1/semesters?include_synthetic=1', $old + ['include_synthetic' => true])->assertCreated();
    }

    public function test_an_older_semester_can_be_edited_and_old_students_added_and_a_turned_off_batch_takes_none(): void
    {
        [$program, , , $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);
        $id = $this->postJson('/api/v1/semesters', ['academic_year' => '2015-2016', 'semester' => '2nd', 'starts_on' => '2016-01-11', 'ends_on' => '2016-05-13', 'program_ids' => [$program->id]])->assertCreated()->json('data.id');
        $this->putJson("/api/v1/semesters/$id", ['academic_year' => '2015-2016', 'semester' => '2nd', 'starts_on' => '2016-01-04', 'ends_on' => '2016-05-20'])->assertOk();
        $this->assertSame('2016-01-04', AcademicTerm::findOrFail($id)->starts_on->toDateString());
        $this->putJson("/api/v1/semesters/$id", ['academic_year' => '2015-2016', 'semester' => '2nd', 'starts_on' => '2016-01-04', 'ends_on' => '2016-05-20', 'is_active' => true])->assertJsonValidationErrors('is_active');

        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin);
        $student = User::factory()->withRole(Role::Student)->create();
        $body = ['user_id' => $student->id, 'student_number' => '090001', 'program_id' => $program->id, 'academic_term_id' => $id, 'year_level' => 4, 'enrolled_on' => '2016-01-04'];
        $batch = ProgramTerm::where('academic_term_id', $id)->firstOrFail();
        $batch->forceFill(['is_active' => false])->save();
        $this->postJson('/api/v1/enrollments', $body)->assertStatus(422);
        $batch->forceFill(['is_active' => true])->save();
        $this->postJson('/api/v1/enrollments', $body)->assertCreated();
    }

    public function test_the_semester_table_lists_only_the_current_environment(): void
    {
        [, $real, $test, $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);

        $off = collect($this->getJson('/api/v1/semesters')->assertOk()->json('data'))->pluck('id');
        $on = collect($this->getJson('/api/v1/semesters?include_synthetic=1')->assertOk()->json('data'))->pluck('id');

        $this->assertEquals([$real->id], $off->all());
        $this->assertEquals([$test->id], $on->all());
        $this->putJson("/api/v1/semesters/{$test->id}", ['academic_year' => '2026-2027', 'semester' => '1st', 'starts_on' => '2026-08-10', 'ends_on' => '2026-12-18'])->assertStatus(422);
    }

    public function test_a_semester_can_be_added_without_dates(): void
    {
        [, , , $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);

        $old = $this->postJson('/api/v1/semesters', ['academic_year' => '2012-2013', 'semester' => '2nd'])->assertCreated()->json('data.id');
        $next = $this->postJson('/api/v1/semesters', ['academic_year' => '2027-2028', 'semester' => '1st'])->assertCreated()->json('data.id');

        // No dates typed: the usual months, marked approximate (shown as months only).
        $this->assertSame(['2013-01-01', '2013-05-31', true], [AcademicTerm::findOrFail($old)->starts_on->toDateString(), AcademicTerm::findOrFail($old)->ends_on->toDateString(), (bool) AcademicTerm::findOrFail($old)->dates_approximate]);
        $this->assertSame('AY 2012–2013 · 2nd Semester · Jan – May 2013', AcademicCalendar::label(AcademicTerm::findOrFail($old), true));
        $this->assertFalse((bool) AcademicTerm::findOrFail($old)->is_active); // that school year is over
        $this->assertTrue((bool) AcademicTerm::findOrFail($next)->is_active);
        $this->postJson('/api/v1/semesters', ['academic_year' => '2012-2013', 'semester' => '2nd'])->assertJsonValidationErrors('semester');
    }

    public function test_a_month_and_year_without_the_day_is_saved_as_months_only(): void
    {
        [, , , $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);

        $id = $this->postJson('/api/v1/semesters', ['academic_year' => '2025-2026', 'semester' => '2nd', 'starts_on' => '2026-01-01', 'ends_on' => '2026-05-31', 'exact_days' => false])->assertCreated()->json('data.id');
        $term = AcademicTerm::findOrFail($id);
        $this->assertTrue((bool) $term->dates_approximate);
        $this->assertSame('AY 2025–2026 · 2nd Semester · Jan – May 2026', AcademicCalendar::label($term, true));

        // With the days typed, the dates are exact.
        $exact = $this->postJson('/api/v1/semesters', ['academic_year' => '2025-2026', 'semester' => 'Summer', 'starts_on' => '2026-06-08', 'ends_on' => '2026-07-17', 'exact_days' => true])->assertCreated()->json('data.id');
        $this->assertFalse((bool) AcademicTerm::findOrFail($exact)->dates_approximate);
    }

    public function test_dates_are_not_limited_only_duplicates_are_refused(): void
    {
        [, , , $coordinator] = $this->setUpWorlds();
        $this->actingAs($coordinator);
        // Dates outside June-July of the academic year are fine (a semester can start early or run late).
        $this->postJson('/api/v1/semesters', ['academic_year' => '2027-2028', 'semester' => '1st', 'starts_on' => '2027-05-03', 'ends_on' => '2028-01-15', 'exact_days' => true])->assertCreated();
        $this->postJson('/api/v1/semesters', ['academic_year' => '2027-2028', 'semester' => '1st'])->assertStatus(422)->assertJsonValidationErrors('semester');
        // The real 2026-2027 1st Semester exists: adding it again is refused.
        $this->postJson('/api/v1/semesters', ['academic_year' => '2026-2027', 'semester' => '1st'])->assertJsonValidationErrors('semester');
    }
}
