<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Jobs\RefreshSemanticEmbedding;
use App\Models\AcademicTerm;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Support\AcademicCalendar;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/**
 * Student profiles → History: view-only past terms, Move to next term (one or many, never automatic, duplicates
 * skipped with a message), Not continuing with a reason, and the one allowed move into an ended term.
 */
class HistoryTermMoveTest extends TestCase
{
    use LazilyRefreshDatabase;

    private User $coordinator;

    private Program $program;

    private AcademicTerm $past;

    private AcademicTerm $current;

    private ProgramTerm $pastProgramTerm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(now()->setDate(2026, 11, 28)->setTime(10, 0));
        $this->program = Program::factory()->create(['code' => 'BSA', 'required_ojt_hours' => 400]);
        $this->coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->coordinator->programs()->attach($this->program->id);
        $this->past = AcademicTerm::factory()->create(['code' => 'PAST-1', 'academic_year' => '2025-2026', 'name' => 'First Semester',
            'starts_on' => '2025-08-19', 'ends_on' => '2025-12-18', 'is_active' => false]);
        $this->current = AcademicTerm::factory()->create(['code' => 'NOW-1', 'academic_year' => '2026-2027', 'name' => 'First Semester',
            'starts_on' => '2026-08-10', 'ends_on' => '2026-12-19', 'is_active' => true]);
        $this->pastProgramTerm = ProgramTerm::factory()->create(['program_id' => $this->program->id, 'academic_term_id' => $this->past->id]);
        $type = RequirementType::factory()->create(['kind' => 'document', 'coordinator_provided' => false]);
        ProgramTermRequirement::factory()->create(['program_term_id' => $this->pastProgramTerm->id, 'requirement_type_id' => $type->id, 'is_required' => true]);
    }

    private function notPlaced(): StudentEnrollment
    {
        return StudentEnrollment::factory()->create(['program_term_id' => $this->pastProgramTerm->id]);
    }

    public function test_a_coordinator_moves_several_not_placed_students_to_the_current_term(): void
    {
        [$ana, $ben] = [$this->notPlaced(), $this->notPlaced()];
        // Ana already has an enrollment in the current term: she is skipped, Ben moves.
        StudentEnrollment::factory()->create(['student_id' => $ana->student_id,
            'program_term_id' => ProgramTerm::factory()->create(['program_id' => $this->program->id, 'academic_term_id' => $this->current->id])->id]);

        $this->actingAs($this->coordinator)->getJson('/api/v1/enrollments/move-targets?enrollment_ids[]='.$ben->id)->assertOk()
            ->assertJsonPath('data.0.id', $this->current->id)->assertJsonPath('data.0.kind', 'current')->assertJsonCount(1, 'data');
        $result = $this->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$ana->id, $ben->id], 'academic_term_id' => $this->current->id])->assertOk();
        $this->assertSame([$ben->id], array_column($result->json('data.moved'), 'id'));
        $this->assertSame($ana->student->user->name.' is already in this term.', $result->json('data.skipped.0.message'));

        $ben->refresh();
        $new = StudentEnrollment::findOrFail($ben->moved_to_enrollment_id);
        $this->assertSame('moved', $ben->term_outcome);
        $this->assertSame($ben->id, (int) $new->moved_from_enrollment_id);
        $this->assertSame($this->current->id, $new->programTerm->academic_term_id);
        $this->assertNull($ana->fresh()->term_outcome);
        // The program's existing setup in that term is used; nothing of the old term is copied.
        $this->assertSame(StudentEnrollment::where('student_id', $ana->student_id)->whereKeyNot($ana->id)->value('program_term_id'), $new->program_term_id);
        $this->assertSame(0, Placement::where('student_enrollment_id', $new->id)->count());

        // History shows where Ben went; the current term shows where he came from, waiting for endorsement.
        $history = collect($this->getJson('/api/v1/enrollments?period=history')->assertOk()->json('data'))->keyBy('id');
        $this->assertSame('moved', $history[$ben->id]['term_outcome']);
        $this->assertSame('AY 2026–2027 · 1st Semester', $history[$ben->id]['moved_to_term']);
        $this->assertFalse($history[$ben->id]['can_move']);
        $this->assertTrue($history[$ana->id]['can_move']);
        $this->assertTrue($history[$ana->id]['requirements_incomplete']);
        $now = collect($this->getJson('/api/v1/enrollments')->json('data'))->keyBy('id');
        $this->assertStringStartsWith('Waiting for endorsement (moved from AY 2025–2026 · 1st Semester)', $now[$new->id]['status_note']);
        // A second move of the same record is refused.
        $again = $this->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$ben->id], 'academic_term_id' => $this->current->id])->assertOk();
        $this->assertStringContainsString('already moved', $again->json('data.skipped.0.message'));
    }

    public function test_only_current_or_upcoming_terms_except_the_configured_ended_term(): void
    {
        $student = $this->notPlaced();
        $endedNext = AcademicTerm::factory()->create(['code' => 'PAST-2', 'academic_year' => '2025-2026', 'name' => 'Second Semester',
            'starts_on' => '2026-01-12', 'ends_on' => '2026-05-15', 'is_active' => false]);
        $this->actingAs($this->coordinator)->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$student->id], 'academic_term_id' => $endedNext->id])
            ->assertOk()->assertJsonCount(0, 'data.moved')->assertJsonPath('data.skipped.0.message', $student->student->user->name.' cannot be moved to AY 2025–2026 · 2nd Semester.');

        config(['internmatch.move_into_ended_terms' => ['PAST-1' => 'PAST-2']]);
        $ids = array_column($this->getJson('/api/v1/enrollments/move-targets?enrollment_ids[]='.$student->id)->json('data'), 'id');
        $this->assertSame([$endedNext->id, $this->current->id], $ids);
        $this->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$student->id], 'academic_term_id' => $endedNext->id])->assertOk()->assertJsonCount(1, 'data.moved');
        // A term the program had no setup in gets the same requirements as the old one.
        $this->assertSame(1, ProgramTermRequirement::where('program_term_id', StudentEnrollment::findOrFail($student->fresh()->moved_to_enrollment_id)->program_term_id)->count());
        // From the ended 2nd Semester the student can go on to the current term with the same button.
        $second = StudentEnrollment::findOrFail($student->fresh()->moved_to_enrollment_id);
        $this->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$second->id], 'academic_term_id' => $this->current->id])->assertOk()->assertJsonCount(1, 'data.moved');
    }

    public function test_students_with_a_placement_stay_in_history_and_history_can_be_edited_but_not_withdrawn(): void
    {
        $finished = Placement::factory()->create(['student_enrollment_id' => $this->notPlaced()->id]);
        DB::table('placements')->where('id', $finished->id)->update(['status' => 'incomplete', 'certified_minutes' => 6000]);
        $placed = StudentEnrollment::findOrFail($finished->student_enrollment_id);

        $this->actingAs($this->coordinator)->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$placed->id], 'academic_term_id' => $this->current->id])
            ->assertOk()->assertJsonCount(0, 'data.moved');
        $this->assertFalse(collect($this->getJson('/api/v1/enrollments?period=history')->json('data'))->firstWhere('id', $placed->id)['can_move']);
        // Older records can be corrected (no year limit), but a past-term student cannot be withdrawn.
        $this->patchJson('/api/v1/enrollments/'.$placed->id, ['year_level' => 3, 'enrolled_on' => $placed->enrolled_on?->toDateString() ?? '2025-08-19'])->assertOk();
        $this->assertSame(3, (int) $placed->fresh()->year_level);
        $this->postJson('/api/v1/enrollments/'.$this->notPlaced()->id.'/withdraw', ['reason' => 'test'])->assertUnprocessable();
    }

    public function test_not_continuing_needs_a_reason_and_only_coordinators_and_admins_may_act(): void
    {
        $student = $this->notPlaced();
        $this->actingAs($student->student->user)->postJson("/api/v1/enrollments/{$student->id}/not-continuing", ['reason' => 'Graduated'])->assertForbidden();
        $this->actingAs($student->student->user)->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$student->id], 'academic_term_id' => $this->current->id])->assertForbidden();
        $this->actingAs(User::factory()->withRole(Role::Supervisor)->create())->getJson('/api/v1/enrollments/move-targets?enrollment_ids[]='.$student->id)->assertForbidden();

        $this->actingAs($this->coordinator)->postJson("/api/v1/enrollments/{$student->id}/not-continuing", ['reason' => ''])->assertUnprocessable();
        $this->postJson("/api/v1/enrollments/{$student->id}/not-continuing", ['reason' => 'Dropped the program'])->assertOk()->assertJsonPath('data.term_outcome', 'not_continuing');
        $this->assertSame('Dropped the program', $student->fresh()->term_outcome_reason);
        $this->postJson('/api/v1/enrollments/move', ['enrollment_ids' => [$student->id], 'academic_term_id' => $this->current->id])->assertOk()->assertJsonCount(0, 'data.moved');
        // Nobody else's students.
        $other = StudentEnrollment::factory()->create(['program_term_id' => ProgramTerm::factory()->create(['academic_term_id' => $this->past->id])->id]);
        $this->postJson("/api/v1/enrollments/{$other->id}/not-continuing", ['reason' => 'Graduated'])->assertNotFound();
    }

    public function test_an_unfinished_internship_stays_in_the_current_term_and_can_be_extended(): void
    {
        $enrollment = $this->notPlaced();
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'supervisor_id' => $supervisor->id]);
        $placement->opportunity->programs()->syncWithoutDetaching([$this->program->id]);
        $placement->moa->update(['expires_on' => '2027-12-31']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        DB::table('placements')->where('id', $placement->id)->update(['status' => 'incomplete', 'certified_minutes' => 364 * 60, 'starts_on' => '2025-08-19',
            'ends_on' => '2025-12-15', 'completed_at' => '2025-12-15 08:00:00']);

        // The term ended, yet the student is listed under Current term with the advice to extend.
        $now = collect($this->actingAs($this->coordinator)->getJson('/api/v1/enrollments')->assertOk()->json('data'))->keyBy('id');
        $this->assertTrue($now->has($enrollment->id));
        $this->assertSame('Needs extension: 364 of 400 hours done, 36 hours left.', $now[$enrollment->id]['status_note']);
        $this->assertSame($placement->id, $now[$enrollment->id]['extend_placement_id']);
        $this->assertTrue(collect($this->getJson('/api/v1/enrollments?period=history')->json('data'))->contains('id', $enrollment->id));

        $this->postJson("/api/v1/placements/{$placement->id}/extend", ['ends_on' => '2026-11-01'])->assertUnprocessable(); // in the past
        $this->actingAs($enrollment->student->user)->postJson("/api/v1/placements/{$placement->id}/extend", ['ends_on' => '2026-12-11'])->assertForbidden();
        $extension = $this->actingAs($this->coordinator)->postJson("/api/v1/placements/{$placement->id}/extend", ['ends_on' => '2026-12-11'])->assertOk()->json('data');
        $this->assertSame('active', $extension['status']);
        $this->assertSame($placement->host_establishment_id, $extension['host_establishment_id']);
        $this->assertSame($supervisor->id, $extension['supervisor_id']);
        $this->postJson("/api/v1/placements/{$placement->id}/extend", ['ends_on' => '2026-12-11'])->assertStatus(409); // only once
        $row = collect($this->getJson('/api/v1/enrollments')->json('data'))->firstWhere('id', $enrollment->id);
        $this->assertStringStartsWith('Extension: finishing the remaining 36 hours', $row['status_note']);
        // The supervisor sees the extended intern under Current term.
        $this->assertContains($extension['id'], array_column($this->actingAs($supervisor)->getJson('/api/v1/placements')->assertOk()->json('data'), 'id'));
    }

    public function test_an_in_campus_internship_extends_without_an_agreement_check(): void
    {
        $enrollment = $this->notPlaced();
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'supervisor_id' => $supervisor->id]);
        $placement->moa->update(['effective_on' => '2025-08-01', 'expires_on' => '2025-12-15']); // placeholder ends before the new date
        $placement->hostEstablishment->update(['in_campus' => true]);
        DB::table('placements')->where('id', $placement->id)->update(['status' => 'incomplete', 'certified_minutes' => 364 * 60, 'starts_on' => '2025-08-19',
            'ends_on' => '2025-12-15', 'completed_at' => '2025-12-15 08:00:00']);

        $this->actingAs($this->coordinator)->postJson("/api/v1/placements/{$placement->id}/extend", ['ends_on' => '2026-12-11'])->assertOk();
        $this->assertSame('2026-12-11', $placement->moa->fresh()->expires_on->toDateString());
    }

    public function test_opportunities_split_by_term_and_copy_from_a_past_term_as_drafts(): void
    {
        $old = Opportunity::factory()->create(['academic_term_id' => $this->past->id, 'status' => 'published', 'title' => 'Accounting Internship']);
        $old->programs()->sync([$this->program->id]);
        Moa::factory()->create(['host_establishment_id' => $old->host_establishment_id])->programs()->sync([$this->program->id]);
        $ids = fn (string $q) => array_column($this->actingAs($this->coordinator)->getJson('/api/v1/opportunities'.$q)->assertOk()->json('data'), 'id');
        $this->assertNotContains($old->id, $ids(''));
        $this->assertContains($old->id, $ids('?period=history'));

        Queue::fake();
        $this->postJson('/api/v1/opportunities/copy-from-term', ['from_term_id' => $this->past->id, 'to_term_id' => $this->current->id])->assertOk()
            ->assertJsonPath('copied', 1)->assertJsonPath('skipped', 0);
        $copy = Opportunity::where('academic_term_id', $this->current->id)->sole();
        // The copy gets its own matching profile, so recommendations do not wait on it.
        Queue::assertPushed(RefreshSemanticEmbedding::class, fn ($job) => $job->kind === 'opportunity' && $job->id === $copy->id);
        $this->assertSame(['draft', 'Accounting Internship'], [$copy->status->value, $copy->title]);
        $this->assertSame([$this->program->id], $copy->programs()->pluck('programs.id')->all());
        $this->assertContains($copy->id, $ids(''));
        // Again: nothing doubles. Into a closed term: refused.
        $this->postJson('/api/v1/opportunities/copy-from-term', ['from_term_id' => $this->past->id, 'to_term_id' => $this->current->id])->assertJsonPath('skipped', 1);
        $this->postJson('/api/v1/opportunities/copy-from-term', ['from_term_id' => $this->current->id, 'to_term_id' => $this->past->id])->assertUnprocessable();
    }

    public function test_a_term_without_exact_days_shows_months_and_the_year_only(): void
    {
        $term = AcademicTerm::factory()->create(['academic_year' => '2025-2026', 'name' => 'Second Semester', 'starts_on' => '2026-01-12', 'ends_on' => '2026-05-15']);
        $this->assertSame('AY 2025–2026 · 2nd Semester · Jan – May 15, 2026', AcademicCalendar::label($term, true));
        $term->forceFill(['dates_approximate' => true])->save();
        $this->assertSame('AY 2025–2026 · 2nd Semester · Jan – May 2026', AcademicCalendar::label($term->fresh(), true));
    }

    public function test_the_archive_view_lists_archived_records_only(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        $live = HostEstablishment::factory()->create();
        $old = HostEstablishment::factory()->create(['archived_at' => now()]);
        $ids = fn (string $q) => array_column($this->actingAs($admin)->getJson('/api/v1/hosts'.$q)->assertOk()->json('data'), 'id');
        $this->assertContains($live->id, $ids(''));
        $this->assertNotContains($old->id, $ids(''));
        $this->assertSame([$old->id], $ids('?archived=1'));
    }

    public function test_the_coordinators_company_evaluation_is_kept_off_the_interns_record(): void
    {
        $placement = Placement::factory()->create(['student_enrollment_id' => $this->notPlaced()->id]);
        $placement->opportunity->programs()->syncWithoutDetaching([$this->program->id]);
        Evaluation::factory()->create(['placement_id' => $placement->id, 'evaluator_id' => $this->coordinator->id, 'status' => 'submitted', 'submitted_at' => now(),
            'evaluation_rubric_id' => EvaluationRubric::where('code', EvaluationRubric::HTE_FORM)->value('id'), 'period' => EvaluationRubric::HTE_COORDINATOR_PERIOD]);
        $this->actingAs($this->coordinator)->getJson("/api/v1/placements/{$placement->id}/evaluations")->assertOk()->assertJsonCount(0, 'data');
        $this->getJson("/api/v1/hosts/{$placement->host_establishment_id}/interns")->assertOk()->assertJsonCount(1, 'company_evaluations');
        $this->assertTrue(EvaluationRubric::isHtePeriod(EvaluationRubric::HTE_COORDINATOR_PERIOD));
        $this->assertSame(0, TimeLog::count());
    }
}
