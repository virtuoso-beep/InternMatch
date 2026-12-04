<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\EvaluationRubric;
use App\Models\Placement;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * The evaluations as the printed UM forms (blanks, Section I task lines, PDF export), the interns listed on a
 * company's page, and the reason shown for a student who was never placed.
 */
class PrintedFormsAndPlacementReasonsTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** @return array{0: Placement, 1: User, 2: User, 3: User} an active placement, its supervisor, student and coordinator */
    private function active(): array
    {
        $this->travelTo(now()->setDate(2026, 9, 19)->setTime(12, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create(['name' => 'Hannah Lagura']);
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-09-01', 'ends_on' => '2026-09-30']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $program = $placement->studentEnrollment->programTerm->program;
        $program->update(['required_ojt_hours' => 400, 'evaluation_rubric_id' => EvaluationRubric::where('code', EvaluationRubric::STUDENT_FORM)->value('id')]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program->id);

        return [$placement, $supervisor, $placement->studentEnrollment->student->user, $coordinator];
    }

    public function test_the_supervisor_fills_in_the_printed_form_and_section_one_is_the_mean_of_its_task_lines(): void
    {
        [$placement, $supervisor] = $this->active();
        $form = EvaluationRubric::with('criteria')->where('code', EvaluationRubric::STUDENT_FORM)->firstOrFail();
        $sectionOne = $form->criteria->first(fn ($c) => str_starts_with($c->name, 'I. '));
        $scores = $form->criteria->reject(fn ($c) => $c->id === $sectionOne->id)->map(fn ($c) => ['criterion_id' => $c->id, 'score' => 4])->values()->all();

        $this->actingAs($supervisor)->getJson("/api/v1/placements/{$placement->id}/evaluations")->assertOk()
            ->assertJsonPath('context.supervisor', 'Hannah Lagura')->assertJsonPath('context.program_code', $placement->studentEnrollment->programTerm->program->code);
        $saved = $this->postJson("/api/v1/placements/{$placement->id}/evaluations", [
            'period' => 'Final', 'status' => 'submitted', 'scores' => $scores,
            'details' => ['department' => 'Audit', 'course' => 'Practicum', 'tasks' => [
                ['task' => 'Prepared bank reconciliation', 'hours' => 120, 'rating' => 5],
                ['task' => 'Encoded sales invoices', 'hours' => 80, 'rating' => 4],
                ['task' => '', 'hours' => '', 'rating' => ''], // an empty printed line is dropped
            ]],
        ])->assertOk();
        $this->assertSame('Audit', $saved->json('data.form_details.department'));
        $this->assertCount(2, $saved->json('data.form_details.tasks'));
        $this->assertSame(4.5, (float) collect($saved->json('data.scores'))->firstWhere('evaluation_criterion_id', $sectionOne->id)['score']);
        // A rating outside the form's 1 to 5 scale is refused.
        $this->postJson("/api/v1/placements/{$placement->id}/evaluations", ['period' => 'Midterm', 'status' => 'draft', 'scores' => $scores,
            'details' => ['tasks' => [['task' => 'Filing', 'hours' => 8, 'rating' => 6]]]])->assertUnprocessable();
    }

    public function test_an_official_evaluation_exports_as_a_pdf_and_the_company_form_stays_away_from_the_supervisor(): void
    {
        [$placement, $supervisor, $student, $coordinator] = $this->active();
        $hte = EvaluationRubric::with('criteria')->where('code', EvaluationRubric::HTE_FORM)->firstOrFail();
        $id = $this->actingAs($student)->postJson("/api/v1/placements/{$placement->id}/evaluations", [
            'form' => 'hte', 'status' => 'submitted', 'comments' => 'Friendly staff.',
            'details' => ['company_department' => 'Accounting'],
            'scores' => $hte->criteria->map(fn ($c) => ['criterion_id' => $c->id, 'score' => 5])->all(),
        ])->assertOk()->json('data.id');

        $pdf = $this->actingAs($coordinator)->get("/api/v1/placements/{$placement->id}/evaluations/{$id}/pdf")->assertOk();
        $this->assertSame('application/pdf', $pdf->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF', $pdf->getContent());
        $this->assertStringContainsString('attachment;', (string) $pdf->headers->get('Content-Disposition'));
        $this->actingAs($student)->get("/api/v1/placements/{$placement->id}/evaluations/{$id}/pdf?inline=1")->assertOk()
            ->assertHeader('Content-Disposition', 'inline; filename="F-13050-026 HTE Evaluation - '.preg_replace('/[^A-Za-z0-9 .,\-]/', '', $student->name).'.pdf"');
        // The company's supervisor never sees the intern's rating of the company, nor someone else's placement.
        $this->actingAs($supervisor)->get("/api/v1/placements/{$placement->id}/evaluations/{$id}/pdf")->assertNotFound();
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->get("/api/v1/placements/{$placement->id}/evaluations/{$id}/pdf")->assertNotFound();
    }

    public function test_a_company_page_lists_its_interns_with_their_result_and_hours(): void
    {
        [$placement, $supervisor, $student, $coordinator] = $this->active();
        DB::table('placements')->where('id', $placement->id)->update(['status' => 'incomplete', 'certified_minutes' => 240 * 60]);
        $hidden = Placement::factory()->create(['host_establishment_id' => $placement->host_establishment_id, 'opportunity_id' => $placement->opportunity_id, 'moa_id' => $placement->moa_id, 'is_synthetic' => true,
            'student_enrollment_id' => StudentEnrollment::factory()->create(['program_term_id' => $placement->studentEnrollment->program_term_id, 'is_synthetic' => true])->id]);

        // The company takes this coordinator's program (how coordinators reach a company's page).
        $placement->opportunity->programs()->syncWithoutDetaching([$placement->studentEnrollment->programTerm->program_id]);
        $rows = $this->actingAs($coordinator)->getJson("/api/v1/hosts/{$placement->host_establishment_id}/interns")->assertOk()->json('data');
        $this->assertSame([$placement->id], array_column($rows, 'id'));
        $this->assertSame('incomplete', $rows[0]['status']);
        $this->assertEquals(240, $rows[0]['hours']);
        $this->assertSame(400, $rows[0]['required_hours']);
        // Test records follow "Include test data".
        $this->assertContains($hidden->id, array_column($this->getJson("/api/v1/hosts/{$placement->host_establishment_id}/interns?include_synthetic=1")->json('data'), 'id'));
        $this->actingAs($student)->getJson("/api/v1/hosts/{$placement->host_establishment_id}/interns")->assertForbidden();
    }

    public function test_student_profiles_say_why_a_student_is_not_placed_and_how_far_an_unfinished_one_got(): void
    {
        [$placement, , , $coordinator] = $this->active();
        DB::table('placements')->where('id', $placement->id)->update(['status' => 'incomplete', 'certified_minutes' => 325 * 60]);
        $term = $placement->studentEnrollment->program_term_id;
        $documents = RequirementType::factory()->count(3)->create(['kind' => 'document', 'coordinator_provided' => false])
            ->map(fn ($type) => ProgramTermRequirement::factory()->create(['program_term_id' => $term, 'requirement_type_id' => $type->id, 'is_required' => true]));
        $waiting = StudentEnrollment::factory()->create(['program_term_id' => $term]);
        RequirementSubmission::factory()->create(['student_enrollment_id' => $waiting->id, 'program_term_requirement_id' => $documents[0]->id, 'status' => 'approved']);
        RequirementSubmission::factory()->create(['student_enrollment_id' => $waiting->id, 'program_term_requirement_id' => $documents[1]->id, 'status' => 'submitted']);
        RequirementSubmission::factory()->create(['student_enrollment_id' => $waiting->id, 'program_term_requirement_id' => $documents[2]->id, 'status' => 'rejected']);

        $rows = collect($this->actingAs($coordinator)->getJson('/api/v1/enrollments')->assertOk()->json('data'))->keyBy('id');
        $this->assertSame('Documents not complete: 1 of 3 approved, 1 waiting for review, 1 returned to the student', $rows[$waiting->id]['status_note']);
        // Hours not finished: the advice is to extend the internship.
        $this->assertSame('Needs extension: 325 of 400 hours done, 75 hours left.', $rows[$placement->student_enrollment_id]['status_note']);
        $this->assertTrue($rows[$placement->student_enrollment_id]['needs_extension']);
    }
}
