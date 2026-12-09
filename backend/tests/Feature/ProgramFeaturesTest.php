<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\EvaluationRubric;
use App\Models\Placement;
use App\Models\User;
use App\Services\ProgramFeatures;
use App\Services\ReportBuilder;
use App\Services\SemanticEmbeddings;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Editing a submitted evaluation again (its writer, until the coordinator countersigns) or returning it for correction
 * (the coordinator), and the features each program switches on: report schedule, health clearances, rotation areas,
 * plus the student's certificates.
 */
class ProgramFeaturesTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** An active placement with its supervisor and the program's coordinator. */
    private function setUpPlacement(): array
    {
        $this->travelTo(now('Asia/Manila')->setDate(2026, 12, 22)->setTime(9, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create(['name' => 'Hannah Lagura']);
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-11-30', 'ends_on' => '2027-01-29']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create(['name' => 'Joe Coordinator']);
        $coordinator->programs()->attach($placement->studentEnrollment->programTerm->program_id);

        return [$placement, $supervisor, $coordinator];
    }

    public function test_a_submitted_evaluation_can_be_edited_again_or_returned_for_correction(): void
    {
        [$placement, $supervisor, $coordinator] = $this->setUpPlacement();
        $form = EvaluationRubric::with('criteria')->where('code', EvaluationRubric::STUDENT_FORM)->firstOrFail();
        $placement->studentEnrollment->programTerm->program->update(['evaluation_rubric_id' => $form->id]);
        $scores = $form->criteria->map(fn ($c) => ['criterion_id' => $c->id, 'score' => 4])->values()->all();
        $url = "/api/v1/placements/{$placement->id}/evaluations";

        $id = $this->actingAs($supervisor)->postJson($url, ['period' => 'Final', 'status' => 'submitted', 'scores' => $scores])->assertOk()->json('data.id');
        // Submitting sends it to the program's coordinator.
        $this->assertTrue(DB::table('notifications')->where('notifiable_id', $coordinator->id)->where('data', 'like', '%Intern evaluation submitted%')->exists());

        // The supervisor edits it again: it becomes a draft, can be changed and submitted again.
        $this->postJson("$url/$id/reopen")->assertOk();
        $this->assertSame('draft', $placement->evaluations()->findOrFail($id)->status->value);
        $this->assertDatabaseHas('audit_logs', ['action' => 'evaluation.reopened']);
        $scores[0]['score'] = 5;
        $this->postJson($url, ['period' => 'Final', 'status' => 'submitted', 'scores' => $scores])->assertOk();

        // Others cannot reopen it; a coordinator must give a reason.
        $this->actingAs($placement->studentEnrollment->student->user)->postJson("$url/$id/reopen")->assertForbidden();
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->postJson("$url/$id/reopen", ['reason' => 'Fix it'])->assertNotFound();
        $this->actingAs($coordinator)->postJson("$url/$id/reopen")->assertUnprocessable();

        // Once countersigned, only the coordinator can open it, by returning it for correction.
        DB::table('evaluations')->where('id', $id)->update(['form_details' => json_encode(['coordinator_signed_by' => 'Joe Coordinator', 'coordinator_signature_id' => 1])]);
        $this->actingAs($supervisor)->postJson("$url/$id/reopen")->assertUnprocessable();
        $this->actingAs($coordinator)->postJson("$url/$id/reopen", ['reason' => 'Write the tasks in Section I.'])->assertOk();
        $details = $placement->evaluations()->findOrFail($id)->form_details;
        $this->assertSame('Write the tasks in Section I.', $details['returned_reason']);
        $this->assertArrayNotHasKey('coordinator_signed_by', $details);
        $this->assertTrue(DB::table('notifications')->where('notifiable_id', $supervisor->id)->where('data', 'like', '%returned for correction%')->exists());
        // The supervisor sees the note while it is a draft; it goes away when submitted again.
        $this->actingAs($supervisor)->getJson($url)->assertJsonPath('data.0.form_details.returned_reason', 'Write the tasks in Section I.');
        $this->postJson($url, ['period' => 'Final', 'status' => 'submitted', 'scores' => $scores, 'details' => ['returned_reason' => 'forged']])->assertOk();
        $this->assertArrayNotHasKey('returned_reason', $placement->evaluations()->findOrFail($id)->form_details ?? []);

        // A Completed internship's evaluations are final.
        $placement->forceFill(['status' => 'completed', 'completed_at' => now()])->save();
        $this->actingAs($coordinator)->postJson("$url/$id/reopen", ['reason' => 'Too late'])->assertUnprocessable();
    }

    public function test_program_features_clearances_report_schedule_and_areas(): void
    {
        [$placement, $supervisor, $coordinator] = $this->setUpPlacement();
        $term = $placement->studentEnrollment->programTerm;
        $features = ['report_every_weeks' => 2, 'clearances' => ['medical', 'fitness'], 'rotation_areas' => ['Recruitment', 'Payroll']];
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->putJson("/api/v1/program-terms/{$term->id}/features", $features)->assertForbidden();
        $this->actingAs($coordinator)->putJson("/api/v1/program-terms/{$term->id}/features", [...$features, 'clearances' => ['blood_type']])->assertUnprocessable();
        $this->putJson("/api/v1/program-terms/{$term->id}/features", $features)->assertOk()->assertJsonPath('data.report_every_weeks', 2);
        $this->assertDatabaseHas('audit_logs', ['action' => 'program_features.configured']);

        // Health clearances: pending until the coordinator marks them; only the result is stored.
        $enrollment = $placement->studentEnrollment;
        $this->assertSame(['Medical exam', 'Physical fitness check'], ProgramFeatures::pendingClearances($enrollment->fresh()));
        $this->postJson("/api/v1/coordinator-students/{$enrollment->id}/clearances", ['kind' => 'neuro', 'status' => 'cleared'])->assertUnprocessable();
        $this->postJson("/api/v1/coordinator-students/{$enrollment->id}/clearances", ['kind' => 'medical', 'status' => 'cleared'])->assertOk();
        $this->assertSame(['Physical fitness check'], ProgramFeatures::pendingClearances($enrollment->fresh()));
        $history = $this->getJson("/api/v1/coordinator-students/{$enrollment->id}/history")->assertOk();
        $this->assertSame('cleared', $history->json('enrollments.0.clearance_list.0.status'));
        $this->actingAs($supervisor)->postJson("/api/v1/coordinator-students/{$enrollment->id}/clearances", ['kind' => 'fitness', 'status' => 'cleared'])->assertForbidden();

        // One report every two weeks: periods start on Nov 30, Dec 14, ...
        $student = $enrollment->student->user;
        $journal = "/api/v1/placements/{$placement->id}/journals";
        $this->actingAs($student)->postJson($journal, ['week_starts_on' => '2026-12-07', 'content' => 'Work done', 'status' => 'draft'])->assertUnprocessable();
        $this->postJson($journal, ['week_starts_on' => '2026-12-14', 'content' => 'Work done', 'status' => 'draft'])->assertOk();
        $this->getJson("/api/v1/placements/{$placement->id}/monitoring")->assertJsonPath('features.report_every_weeks', 2);

        // Areas covered: ticked by the supervisor, listed areas only; shown in the terminal report.
        $this->actingAs($supervisor)->putJson("/api/v1/placements/{$placement->id}/rotation-areas", ['areas' => ['Training']])->assertUnprocessable();
        $this->putJson("/api/v1/placements/{$placement->id}/rotation-areas", ['areas' => ['Payroll']])->assertOk();
        $this->actingAs($student)->putJson("/api/v1/placements/{$placement->id}/rotation-areas", ['areas' => []])->assertForbidden();
        $report = app(ReportBuilder::class)->build($term->fresh(), 'terminal', true);
        $this->assertSame('1 of 2', $report['rows'][0][array_search('areas_covered', $report['columns'], true)]);
    }

    public function test_students_list_certificates_and_the_resume_stays_a_requirement(): void
    {
        [$placement, $supervisor, $coordinator] = $this->setUpPlacement();
        $student = $placement->studentEnrollment->student->user;
        // The resume is uploaded under Requirements, so the profile has no resume upload of its own.
        $this->actingAs($student)->post('/api/v1/profile/resume', ['resume' => UploadedFile::fake()->create('cv.pdf', 20, 'application/pdf')], ['Accept' => 'application/json'])->assertNotFound();
        $this->assertArrayNotHasKey('resume_uploaded_at', $this->getJson('/api/v1/profile')->assertOk()->json('data'));
        $this->putJson('/api/v1/profile/certificates', ['certificates' => [['name' => 'TESDA NC II Computer Systems Servicing', 'issuer' => 'TESDA', 'year' => 2025]]])->assertOk();

        $enrollment = $placement->student_enrollment_id;
        $history = $this->actingAs($coordinator)->getJson("/api/v1/coordinator-students/$enrollment/history")->assertOk();
        $this->assertSame('TESDA', $history->json('student.user.profile.certificates.0.issuer'));
        $this->actingAs($supervisor)->putJson('/api/v1/profile/certificates', ['certificates' => []])->assertForbidden();
    }

    public function test_bsit_certificates_count_in_matching_and_other_programs_are_unchanged(): void
    {
        [$placement] = $this->setUpPlacement();
        $student = $placement->studentEnrollment->student;
        $student->user->profile()->updateOrCreate([], [])->forceFill(['certificates' => [['name' => 'TESDA NC II Computer Systems Servicing', 'issuer' => 'TESDA', 'year' => 2025]]])->save();
        $embeddings = app(SemanticEmbeddings::class);
        $placement->studentEnrollment->programTerm->program->update(['code' => 'BSA-TEST']);
        $this->assertStringNotContainsString('TESDA', $embeddings->source($student->fresh()));
        $placement->studentEnrollment->programTerm->program->update(['code' => 'BSIT']);
        $this->assertStringContainsString('TESDA NC II Computer Systems Servicing', $embeddings->source($student->fresh()));
    }
}
