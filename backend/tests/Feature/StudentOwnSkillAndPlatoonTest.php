<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Competency;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\RotationPlatoon;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class StudentOwnSkillAndPlatoonTest extends TestCase
{
    use RefreshDatabase;

    private function enrolled(string $code = 'BSCRIM'): array
    {
        $program = Program::factory()->create(['code' => $code, 'name' => $code]);
        $term = AcademicTerm::factory()->create(['code' => 'T-'.$code, 'is_active' => true, 'starts_on' => now()->subMonth(), 'ends_on' => now()->addMonths(3)]);
        $user = User::factory()->withRole(Role::Student)->create();
        $student = Student::create(['user_id' => $user->id, 'student_number' => (string) random_int(100000, 999999)]);
        $batch = ProgramTerm::firstOrCreate(['program_id' => $program->id, 'academic_term_id' => $term->id], ['required_minutes' => 24000]);
        $enrollment = StudentEnrollment::create(['student_id' => $student->id, 'program_term_id' => $batch->id, 'required_minutes' => 24000, 'status' => 'enrolled', 'enrolled_on' => now()->toDateString()]);

        return [$user, $enrollment, $batch];
    }

    public function test_student_can_add_a_skill_that_is_not_in_the_list(): void
    {
        [$user] = $this->enrolled();
        $this->actingAs($user)->postJson('/api/v1/competencies', ['name' => '  Crowd   control ', 'level' => 75])
            ->assertOk()->assertJsonPath('data.competency.name', 'Crowd control');
        $skill = Competency::where('name', 'Crowd control')->firstOrFail();
        $this->assertStringStartsWith('STU-', $skill->code);
        // Typing the same skill again reuses it, in any letter case.
        $this->actingAs($user)->postJson('/api/v1/competencies', ['name' => 'crowd control', 'level' => 100])->assertOk();
        $this->assertSame(1, Competency::whereRaw('LOWER(name) = ?', ['crowd control'])->count());
        $this->assertSame(1, $user->student->studentCompetencies()->count());
        // Student-made skills stay out of the coordinator's skill picker.
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $names = collect($this->actingAs($coordinator)->getJson('/api/v1/placement-reference')->json('competencies'))->pluck('name');
        $this->assertNotContains('Crowd control', $names);
    }

    private function listed(Program $program, string $name, bool $test): Competency
    {
        $skill = Competency::factory()->create(['name' => $name, 'is_active' => true]);
        $skill->forceFill(['is_synthetic' => $test])->save();
        DB::table('program_competencies')->insert(['program_id' => $program->id, 'competency_id' => $skill->id]);

        return $skill;
    }

    public function test_real_student_is_offered_real_skills_only_and_each_name_once(): void
    {
        [$user, , $batch] = $this->enrolled();
        $testTwin = $this->listed($batch->program, 'patrol work', true);
        $real = $this->listed($batch->program, 'Patrol Work', false);
        $testOnly = $this->listed($batch->program, 'Sample Skill', true);
        $list = fn () => collect($this->actingAs($user->fresh())->getJson('/api/v1/competencies')->assertOk()->json('vocabulary'))->pluck('id')->all();

        $this->assertSame([$real->id], $list());
        $this->actingAs($user)->postJson('/api/v1/competencies', ['competency_id' => $testOnly->id, 'level' => 50])->assertJsonValidationErrors('competency_id');
        // A skill already saved under the same name is updated, not listed twice.
        $user->student->studentCompetencies()->create(['competency_id' => $testTwin->id, 'level' => 25]);
        $this->actingAs($user)->postJson('/api/v1/competencies', ['competency_id' => $real->id, 'level' => 75])->assertOk();
        $this->assertSame([[$testTwin->id, 75]], $user->student->studentCompetencies()->get()->map(fn ($item) => [$item->competency_id, (int) $item->level])->all());

        // A test student sees the real skill once, plus the test-only one.
        $user->student->forceFill(['is_synthetic' => true])->save();
        $this->assertSame([$real->id, $testOnly->id], $list());
    }

    public function test_coordinator_is_offered_test_skills_only_in_test_data(): void
    {
        [, , $batch] = $this->enrolled();
        $this->listed($batch->program, 'patrol work', true);
        $real = $this->listed($batch->program, 'Patrol Work', false);
        $testOnly = $this->listed($batch->program, 'Sample Skill', true);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($batch->program_id);
        $list = fn (string $query) => collect($this->actingAs($coordinator)->getJson('/api/v1/placement-reference'.$query)->assertOk()->json('competencies'))->pluck('id')->all();

        $this->assertSame([$real->id], $list(''));
        $this->assertSame([$real->id, $testOnly->id], $list('?include_synthetic=1'));
    }

    public function test_own_skill_name_is_checked(): void
    {
        [$user] = $this->enrolled();
        $this->actingAs($user)->postJson('/api/v1/competencies', ['name' => 'x', 'level' => 50])->assertJsonValidationErrors('name');
        $this->actingAs($user)->postJson('/api/v1/competencies', ['name' => '<script>', 'level' => 50])->assertJsonValidationErrors('name');
        $this->actingAs($user)->postJson('/api/v1/competencies', ['level' => 50])->assertJsonValidationErrors(['name', 'competency_id']);
    }

    public function test_student_picks_own_platoon_only_in_own_batch(): void
    {
        [$user, $enrollment, $batch] = $this->enrolled();
        $alpha = RotationPlatoon::create(['program_term_id' => $batch->id, 'name' => 'ALPHA', 'sort' => 1]);
        RotationPlatoon::create(['program_term_id' => $batch->id, 'name' => 'BRAVO', 'sort' => 2]);
        [, , $otherBatch] = $this->enrolled('BSA');
        $other = RotationPlatoon::create(['program_term_id' => $otherBatch->id, 'name' => 'CHARLIE', 'sort' => 1]);

        $this->actingAs($user)->getJson("/api/v1/enrollments/{$enrollment->id}/platoon")
            ->assertOk()->assertJsonPath('data.platoon_id', null)->assertJsonCount(2, 'data.platoons');
        $this->actingAs($user)->putJson("/api/v1/enrollments/{$enrollment->id}/platoon", ['platoon_id' => $other->id])
            ->assertJsonValidationErrors('platoon_id');
        $this->actingAs($user)->putJson("/api/v1/enrollments/{$enrollment->id}/platoon", ['platoon_id' => $alpha->id])
            ->assertOk()->assertJsonPath('data.platoon_id', $alpha->id);
        $this->assertSame($alpha->id, $enrollment->refresh()->rotation_platoon_id);

        // Another student cannot see or change this student's platoon.
        [$stranger] = $this->enrolled('BSIT');
        $this->actingAs($stranger)->putJson("/api/v1/enrollments/{$enrollment->id}/platoon", ['platoon_id' => $alpha->id])->assertNotFound();
    }

    public function test_bscrim_student_sees_the_platoon_box_before_platoons_exist(): void
    {
        [$user, $enrollment] = $this->enrolled('BSCRIM');
        $this->actingAs($user)->getJson("/api/v1/enrollments/{$enrollment->id}/platoon")
            ->assertOk()->assertJsonPath('data.uses_rotation', true)->assertJsonCount(0, 'data.platoons');
        [$other, $otherEnrollment] = $this->enrolled('BSA');
        $this->actingAs($other)->getJson("/api/v1/enrollments/{$otherEnrollment->id}/platoon")
            ->assertOk()->assertJsonPath('data.uses_rotation', false);
    }
}
