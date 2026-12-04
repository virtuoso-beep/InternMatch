<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\ProgramTerm;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class RequirementWorkflowTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function context(): array
    {
        Storage::fake('local');
        $enrollment = StudentEnrollment::factory()->create();
        $requirement = ProgramTermRequirement::factory()->create(['program_term_id' => $enrollment->program_term_id]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);

        return [$enrollment, $requirement, $coordinator];
    }

    private function upload(StudentEnrollment $enrollment, ProgramTermRequirement $requirement): int
    {
        return $this->actingAs($enrollment->student->user)->postJson('/api/v1/enrollments/'.$enrollment->id.'/requirements', [
            'requirement_id' => $requirement->id, 'file' => UploadedFile::fake()->create('insurance.pdf', 100, 'application/pdf'),
        ])->assertCreated()->assertJsonMissingPath('data.document.path')->assertJsonMissingPath('data.document.disk')->json('data.id');
    }

    public function test_document_upload_revision_review_notification_and_download_are_persisted(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $id = $this->upload($enrollment, $requirement);
        $submission = RequirementSubmission::findOrFail($id);
        Storage::disk('local')->assertExists($submission->document->path);
        $this->get('/api/v1/submissions/'.$id.'/document')->assertDownload('insurance.pdf');
        $this->getJson('/api/v1/enrollments/'.$enrollment->id.'/requirements')->assertJsonPath('submissions.0.revision', 1);
        $this->actingAs($coordinator)->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'under_review'])->assertOk()->assertJsonPath('data.status', 'under_review');
        $this->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'rejected'])->assertUnprocessable();
        $this->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'rejected', 'comments' => 'Upload the signed page.'])->assertOk()->assertJsonPath('data.reviews.0.comments', 'Upload the signed page.');
        $this->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'approved'])->assertForbidden();
        $second = $this->upload($enrollment, $requirement);
        $this->assertDatabaseHas('requirement_submissions', ['id' => $second, 'revision' => 2, 'status' => 'submitted']);
        $this->actingAs($coordinator)->postJson('/api/v1/submissions/'.$second.'/review', ['status' => 'approved'])->assertOk();
        // Approved by mistake: only "back to under review" is allowed, then it can be decided again.
        $this->postJson('/api/v1/submissions/'.$second.'/review', ['status' => 'rejected', 'comments' => 'Not allowed directly.'])->assertForbidden();
        $this->postJson('/api/v1/submissions/'.$second.'/review', ['status' => 'under_review'])->assertOk()->assertJsonPath('data.status', 'under_review');
        $this->assertDatabaseHas('audit_logs', ['action' => 'requirement.approval_undone']);
        $this->postJson('/api/v1/submissions/'.$second.'/review', ['status' => 'approved'])->assertOk();
        $notifications = $this->actingAs($enrollment->student->user)->getJson('/api/v1/notifications')->assertOk()->assertJsonPath('unread_count', 5)->json('data');
        $this->patchJson('/api/v1/notifications/'.$notifications[0]['id'].'/read')->assertNoContent();
        $this->getJson('/api/v1/notifications')->assertJsonPath('unread_count', 4);
        $this->assertDatabaseCount('requirement_reviews', 3);
        $this->assertDatabaseCount('audit_logs', 7);
    }

    public function test_document_and_notification_access_cannot_cross_ownership_or_program(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $id = $this->upload($enrollment, $requirement);
        $this->actingAs($coordinator)->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'under_review'])->assertOk();
        $notification = $enrollment->student->user->notifications()->firstOrFail();
        foreach ([Role::Student, Role::Coordinator, Role::Dean, Role::Supervisor] as $role) {
            $user = User::factory()->withRole($role)->create();
            $this->actingAs($user)->get('/api/v1/submissions/'.$id.'/document')->assertForbidden();
            $this->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'approved'])->assertForbidden();
            $this->getJson('/api/v1/notifications')->assertJsonCount(0, 'data');
            $this->patchJson('/api/v1/notifications/'.$notification->id.'/read')->assertNotFound();
        }
        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin)->get('/api/v1/submissions/'.$id.'/document')->assertDownload();
        $this->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'approved'])->assertForbidden();
    }

    public function test_only_latest_revision_can_be_reviewed_and_foreign_requirement_cannot_be_uploaded(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $id = $this->upload($enrollment, $requirement);
        $this->upload($enrollment, $requirement);
        $this->actingAs($coordinator)->postJson('/api/v1/submissions/'.$id.'/review', ['status' => 'approved'])->assertConflict();
        $other = ProgramTermRequirement::factory()->create();
        $this->actingAs($enrollment->student->user)->postJson('/api/v1/enrollments/'.$enrollment->id.'/requirements', ['requirement_id' => $other->id, 'file' => UploadedFile::fake()->create('a.pdf', 10, 'application/pdf')])->assertNotFound();
        $this->postJson('/api/v1/enrollments/'.$enrollment->id.'/requirements', ['requirement_id' => $requirement->id, 'file' => UploadedFile::fake()->create('a.exe', 10, 'application/octet-stream')])->assertUnprocessable();
        $this->assertDatabaseCount('documents', 2);
        $this->assertDatabaseCount('requirement_reviews', 0);
    }

    public function test_requirement_configuration_is_program_scoped_and_updates_in_place(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $payload = ['requirement_type_id' => $requirement->requirement_type_id, 'is_required' => true, 'required_before_deployment' => true, 'due_at' => '2026-10-01 09:00:00'];
        $this->actingAs($coordinator)->postJson('/api/v1/program-terms/'.$enrollment->program_term_id.'/requirements', $payload)->assertOk();
        $this->assertDatabaseCount('program_term_requirements', 1);
        $other = StudentEnrollment::factory()->create();
        $this->getJson('/api/v1/requirement-configuration')->assertOk()->assertJsonCount(1, 'program_terms')->assertJsonPath('program_terms.0.id', $enrollment->program_term_id);
        $this->postJson('/api/v1/program-terms/'.$other->program_term_id.'/requirements', $payload)->assertForbidden();
        $this->actingAs($enrollment->student->user)->postJson('/api/v1/program-terms/'.$enrollment->program_term_id.'/requirements', $payload)->assertForbidden();
    }

    public function test_pdf_previews_inline_for_review_and_word_files_still_download(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $pdf = $this->upload($enrollment, $requirement);
        $this->actingAs($coordinator)->get('/api/v1/submissions/'.$pdf.'/document?inline=1')->assertOk()
            ->assertHeader('Content-Type', 'application/pdf')->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('Content-Disposition', 'inline; filename=insurance.pdf');
        $this->get('/api/v1/submissions/'.$pdf.'/document')->assertDownload('insurance.pdf');

        $word = $this->actingAs($enrollment->student->user)->postJson('/api/v1/enrollments/'.$enrollment->id.'/requirements', ['requirement_id' => $requirement->id,
            'file' => UploadedFile::fake()->create('resume.docx', 20, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])->json('data.id');
        $this->actingAs($coordinator)->get('/api/v1/submissions/'.$word.'/document?inline=1')->assertDownload('resume.docx');
        $this->getJson('/api/v1/submissions/'.$pdf.'/document?preview=text')->assertUnprocessable();
        $this->actingAs(StudentEnrollment::factory()->create()->student->user)->get('/api/v1/submissions/'.$pdf.'/document?inline=1')->assertForbidden();
    }

    public function test_word_files_show_their_text_for_review(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $docx = tempnam(sys_get_temp_dir(), 'docx');
        $zip = new \ZipArchive;
        $zip->open($docx, \ZipArchive::OVERWRITE);
        $zip->addFromString('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Anne Dela Cruz</w:t></w:r></w:p>'
            .'<w:p><w:r><w:t>Objective: bookkeeping &amp; tax</w:t></w:r></w:p><w:p></w:p></w:body></w:document>');
        $zip->close();
        $id = $this->actingAs($enrollment->student->user)->postJson('/api/v1/enrollments/'.$enrollment->id.'/requirements', ['requirement_id' => $requirement->id,
            'file' => new UploadedFile($docx, 'resume.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', null, true)])->assertCreated()->json('data.id');
        $this->actingAs($coordinator)->getJson('/api/v1/submissions/'.$id.'/document?preview=text')->assertOk()
            ->assertExactJson(['paragraphs' => ['Anne Dela Cruz', 'Objective: bookkeeping & tax']]);
    }

    public function test_requirement_can_be_removed_only_while_nobody_has_submitted_it(): void
    {
        [$enrollment, $requirement, $coordinator] = $this->context();
        $url = '/api/v1/program-terms/'.$enrollment->program_term_id.'/requirements/'.$requirement->id;
        $this->actingAs($enrollment->student->user)->deleteJson($url)->assertForbidden();
        $other = StudentEnrollment::factory()->create();
        $outsider = ProgramTermRequirement::factory()->create(['program_term_id' => $other->program_term_id]);
        $this->actingAs($coordinator)->deleteJson('/api/v1/program-terms/'.$other->program_term_id.'/requirements/'.$outsider->id)->assertForbidden();

        $this->upload($enrollment, $requirement); // a student has submitted it: keep it
        $this->actingAs($coordinator)->deleteJson($url)->assertConflict()
            ->assertJsonPath('message', 'Students have already submitted this requirement, so it cannot be removed. Make it optional instead.');
        $this->assertDatabaseHas('program_term_requirements', ['id' => $requirement->id]);

        $unused = ProgramTermRequirement::factory()->create(['program_term_id' => $enrollment->program_term_id]);
        $this->deleteJson('/api/v1/program-terms/'.$enrollment->program_term_id.'/requirements/'.$unused->id)->assertNoContent();
        $this->assertDatabaseMissing('program_term_requirements', ['id' => $unused->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'requirement.removed']);
    }

    public function test_coordinator_can_add_a_requirement_that_is_not_in_the_list(): void
    {
        $term = ProgramTerm::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($term->program_id);
        $url = '/api/v1/program-terms/'.$term->id.'/requirements';
        $when = ['is_required' => true, 'required_before_deployment' => true];

        $this->actingAs($coordinator)->postJson($url, $when)->assertUnprocessable()->assertJsonValidationErrors('new_type_name');
        $this->postJson($url, $when + ['new_type_name' => '  Vaccination   Card ', 'new_type_kind' => 'document'])->assertOk();
        $type = RequirementType::where('name', 'Vaccination Card')->firstOrFail();
        $this->assertSame('document', $type->kind);
        $this->assertDatabaseHas('program_term_requirements', ['program_term_id' => $term->id, 'requirement_type_id' => $type->id]);
        // The same name again (other capitalisation) reuses it instead of adding a twin.
        $this->postJson($url, $when + ['new_type_name' => 'vaccination card', 'new_type_kind' => 'document'])->assertOk();
        $this->assertSame(1, RequirementType::whereRaw('LOWER(name) = ?', ['vaccination card'])->count());
    }
}
