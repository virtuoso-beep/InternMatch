<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class RealChangesReachTestTwinTest extends TestCase
{
    use RefreshDatabase;

    private Program $program;

    private User $coordinator;

    private AcademicTerm $real;

    private AcademicTerm $test;

    protected function setUp(): void
    {
        parent::setUp();
        $this->program = Program::factory()->create(['code' => 'BSCRIM', 'name' => 'BS Criminology', 'required_ojt_hours' => 540]);
        $this->coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->coordinator->programs()->attach($this->program->id);
        $this->real = AcademicTerm::factory()->create(['code' => 'R-1', 'name' => 'First Semester', 'academic_year' => '2026-2027', 'is_synthetic' => false, 'is_active' => true, 'starts_on' => now()->subMonth(), 'ends_on' => now()->addMonths(3)]);
        $this->test = AcademicTerm::factory()->create(['code' => 'T-1', 'name' => 'First Semester', 'academic_year' => '2026-2027', 'is_synthetic' => true, 'is_active' => true, 'starts_on' => now()->subMonth(), 'ends_on' => now()->addMonths(3)]);
    }

    private function batch(AcademicTerm $term): ProgramTerm
    {
        return ProgramTerm::firstOrCreate(['program_id' => $this->program->id, 'academic_term_id' => $term->id], ['required_minutes' => 32400]);
    }

    public function test_editing_a_real_semester_changes_its_test_twin_too(): void
    {
        $end = now()->addMonths(4)->toDateString();
        $this->actingAs($this->coordinator)->putJson("/api/v1/semesters/{$this->real->id}", [
            'academic_year' => '2026-2027', 'semester' => '1st', 'starts_on' => $this->real->starts_on->toDateString(), 'ends_on' => $end,
        ])->assertOk();
        $this->assertSame($end, $this->real->refresh()->ends_on->toDateString());
        $this->assertSame($end, $this->test->refresh()->ends_on->toDateString());
    }

    public function test_editing_a_test_semester_never_changes_the_real_one(): void
    {
        $realEnd = $this->real->ends_on->toDateString();
        $this->actingAs($this->coordinator)->putJson("/api/v1/semesters/{$this->test->id}?include_synthetic=1", [
            'academic_year' => '2026-2027', 'semester' => '1st', 'starts_on' => $this->test->starts_on->toDateString(), 'ends_on' => now()->addMonths(5)->toDateString(),
        ])->assertOk();
        $this->assertSame($realEnd, $this->real->refresh()->ends_on->toDateString());
    }

    public function test_real_batch_settings_reach_the_test_batch_and_not_back(): void
    {
        [$realBatch, $testBatch] = [$this->batch($this->real), $this->batch($this->test)];
        $this->actingAs($this->coordinator)->patchJson("/api/v1/batches/{$realBatch->id}", ['is_active' => false])->assertOk();
        $this->assertFalse($testBatch->refresh()->is_active);
        $realBatch->forceFill(['program_features' => ['report_every_weeks' => 2]])->save();
        $this->assertSame(['report_every_weeks' => 2], $testBatch->refresh()->program_features);
        // Test never changes Real.
        $this->actingAs($this->coordinator)->patchJson("/api/v1/batches/{$testBatch->id}?include_synthetic=1", ['is_active' => true])->assertOk();
        $this->assertFalse($realBatch->refresh()->is_active);
    }

    public function test_adding_in_real_never_adds_in_test(): void
    {
        $this->actingAs($this->coordinator)->postJson("/api/v1/semesters/{$this->real->id}/batches", ['program_id' => $this->program->id])->assertSuccessful();
        $this->assertSame(1, ProgramTerm::where('academic_term_id', $this->real->id)->count());
        $this->assertSame(0, ProgramTerm::where('academic_term_id', $this->test->id)->count());
    }

    public function test_nothing_is_copied_when_the_twin_is_not_clear(): void
    {
        AcademicTerm::factory()->create(['code' => 'T-2', 'name' => '1st Semester', 'academic_year' => '2026-2027', 'is_synthetic' => true]);
        $before = $this->test->ends_on->toDateString();
        $this->real->forceFill(['ends_on' => now()->addMonths(6)])->save();
        $this->assertSame($before, $this->test->refresh()->ends_on->toDateString());
    }

    public function test_a_program_without_hours_gets_a_plain_message(): void
    {
        $this->program->forceFill(['required_ojt_hours' => null])->save();
        $this->actingAs($this->coordinator)->postJson("/api/v1/semesters/{$this->real->id}/batches", ['program_id' => $this->program->id])
            ->assertUnprocessable()->assertJsonValidationErrors('program_id');
    }
}
