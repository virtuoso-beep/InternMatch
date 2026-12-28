<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\User;
use Dompdf\Dompdf;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** One endorsement letter, uploaded by the coordinator, completes the requirement for the students it covers. */
class EndorsementTest extends TestCase
{
    use LazilyRefreshDatabase;

    private ProgramTerm $term;

    private HostEstablishment $host;

    private User $coordinator;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        $this->term = ProgramTerm::factory()->create();
        $this->host = HostEstablishment::factory()->create(['name' => 'National Food Authority']);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $this->host->id, 'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id, 'capacity' => 10]);
        $this->coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->coordinator->programs()->attach($this->term->program_id);
        // The student requirement list includes the endorsement letter, provided by the coordinator.
        $type = RequirementType::factory()->create(['name' => 'Endorsement Letter', 'kind' => 'document', 'coordinator_provided' => true]);
        $this->term->requirements()->create(['requirement_type_id' => $type->id, 'is_required' => true, 'required_before_deployment' => true]);
    }

    private function placed(string $status = 'approved', array $enrollment = []): StudentEnrollment
    {
        $record = StudentEnrollment::factory()->create($enrollment + ['program_term_id' => $this->term->id]);
        $opportunity = Opportunity::factory()->create(['host_establishment_id' => $this->host->id, 'academic_term_id' => $this->term->academic_term_id]);
        Placement::factory()->create(['student_enrollment_id' => $record->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $this->host->id, 'status' => $status,
            'supervisor_id' => $status === 'active' ? User::factory()->withRole(Role::Supervisor)->create()->id : null, 'starts_on' => $status === 'active' ? '2026-11-17' : null]);

        return $record;
    }

    private function upload(array $students, ?User $as = null)
    {
        return $this->actingAs($as ?? $this->coordinator)->post("/api/v1/hosts/{$this->host->id}/endorsements", [
            'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id,
            'file' => UploadedFile::fake()->create('endorsement.pdf', 80, 'application/pdf'),
            'received_by' => 'Andre Sumalpong', 'received_on' => '2026-11-16',
            'student_enrollment_ids' => array_map(fn ($s) => $s->id, $students),
        ], ['Accept' => 'application/json']);
    }

    private function endorsementOf(StudentEnrollment $student): ?array
    {
        return $this->actingAs($student->student->user)->getJson("/api/v1/enrollments/{$student->id}/requirements")->assertOk()->json('endorsement');
    }

    public function test_upload_completes_checked_students_and_unchecked_ones_stay_not_submitted(): void
    {
        // The letter comes before placement: students not placed yet can be covered too, several at once.
        [$ana, $ben, $carl] = [$this->placed(), $this->placed('active'), $this->placed()];
        $pending = $this->placed('pending');
        $notPlaced = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $this->placed('approved', ['is_synthetic' => true]); // test data: never offered

        $offered = $this->actingAs($this->coordinator)->getJson("/api/v1/hosts/{$this->host->id}/endorsement-options")->assertOk()->json('students');
        $this->assertEqualsCanonicalizing([$ana->id, $ben->id, $carl->id, $pending->id, $notPlaced->id], array_column($offered, 'id'));
        $this->assertFalse(collect($offered)->firstWhere('id', $notPlaced->id)['placed_here']);
        // "Received by" suggestions: the company contact first.
        $this->host->update(['contact_name' => 'Andre Sumalpong']);
        $this->assertSame(['name' => 'Andre Sumalpong', 'role' => 'Company contact'], $this->getJson("/api/v1/hosts/{$this->host->id}/endorsement-options")->json('people.0'));
        // Real data never looks at test data: the test student is not counted or mentioned (user rule, 2026-12-15).
        $this->assertSame(0, $this->getJson("/api/v1/hosts/{$this->host->id}/endorsement-options")->json('not_listed.test_students'));

        $id = $this->upload([$ana, $ben])->assertCreated()->assertJsonCount(2, 'data.students')->json('data.id'); // Carl unchecked
        // The file name and type come along so the student's page can preview the letter.
        $this->assertSame(['id' => $id, 'received_on' => '2026-11-16', 'file_name' => 'endorsement.pdf', 'file_mime' => 'application/pdf'], $this->endorsementOf($ana));
        $this->assertNull($this->endorsementOf($carl));
        $this->actingAs($ana->student->user)->get("/api/v1/endorsements/{$id}/file")->assertOk()->assertDownload('endorsement.pdf');
        $this->actingAs($carl->student->user)->get("/api/v1/endorsements/{$id}/file")->assertNotFound();

        $response = $this->actingAs($this->coordinator)->getJson('/api/v1/requirement-tracking')->assertOk();
        // The letter is the coordinator's upload: counted on its own, never as a student's missing document.
        $this->assertSame(['covered' => 2, 'total' => 5], $response->json('summary.letters'));
        $this->assertSame(0, $response->json('summary.missing'));
        $this->assertSame(3, $response->json('student_counts.no_letter')); // Carl, the pending student, the student not placed yet
        $this->assertSame(0, $response->json('student_counts.missing'));

        // Edit: add Carl. Delete: everyone back to "Not yet submitted".
        $this->post("/api/v1/endorsements/{$id}/update", ['received_by' => 'Andre Sumalpong', 'received_on' => '2026-11-17', 'student_enrollment_ids' => [$ana->id, $ben->id, $carl->id]], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonCount(3, 'data.students');
        $this->assertSame('2026-11-17', $this->endorsementOf($carl)['received_on']);
        $this->actingAs($this->coordinator)->deleteJson("/api/v1/endorsements/{$id}")->assertNoContent();
        $this->assertNull($this->endorsementOf($ana));
        $this->assertDatabaseHas('audit_logs', ['action' => 'endorsement.deleted']);
    }

    /** A batch of a test semester (same program): test students live only there. */
    private function practiceBatch(): ProgramTerm
    {
        return ProgramTerm::factory()->create(['program_id' => $this->term->program_id, 'academic_term_id' => AcademicTerm::factory()->create(['is_synthetic' => true])->id]);
    }

    private function postLetter(HostEstablishment $host, ProgramTerm $batch, array $ids, bool $test)
    {
        return $this->actingAs($this->coordinator)->post("/api/v1/hosts/{$host->id}/endorsements".($test ? '?include_synthetic=1' : ''), [
            'program_id' => $batch->program_id, 'academic_term_id' => $batch->academic_term_id,
            'file' => UploadedFile::fake()->create('endorsement.pdf', 80, 'application/pdf'),
            'received_by' => 'Andre Sumalpong', 'received_on' => '2026-11-16', 'student_enrollment_ids' => $ids,
        ], ['Accept' => 'application/json']);
    }

    public function test_with_the_switch_on_only_test_students_of_test_semesters_are_offered_and_saved(): void
    {
        $real = $this->placed();
        $batch = $this->practiceBatch();
        $test = StudentEnrollment::factory()->create(['program_term_id' => $batch->id, 'is_synthetic' => true]);
        // Off: test students are neither offered nor accepted.
        $this->assertSame([$real->id], array_column($this->actingAs($this->coordinator)->getJson("/api/v1/hosts/{$this->host->id}/endorsement-options")->json('students'), 'id'));
        $this->upload([$test])->assertUnprocessable();
        // On: only test semesters and their test students; the shared (real) company is used as it is.
        $options = $this->getJson("/api/v1/hosts/{$this->host->id}/endorsement-options?include_synthetic=1&program_id={$batch->program_id}&academic_term_id={$batch->academic_term_id}")->assertOk();
        $this->assertSame([$batch->academic_term_id], array_column($options->json('terms'), 'id'));
        $this->assertSame([$test->id], array_column($options->json('students'), 'id'));
        $this->postLetter($this->host, $this->term, [$real->id], true)->assertUnprocessable();
        $this->postLetter($this->host, $batch, [$test->id], true)->assertCreated()->assertJsonCount(1, 'data.students');
        $this->assertSame('2026-11-16', $this->endorsementOf($test)['received_on']);
        $this->assertFalse((bool) $this->host->fresh()->is_synthetic);
    }

    public function test_the_letter_is_read_and_the_students_it_names_are_found(): void
    {
        [$ana, $ben, $carl] = [$this->placed(), $this->placed(), $this->placed()];
        $ana->student->user->update(['name' => 'Patricia Mae Larica Abrenica']);
        $carl->student->user->update(['name' => 'Tristan Paul Espinosa']);
        $pdf = new Dompdf;
        $pdf->loadHtml('<p>Dear Sir/Madam, we endorse the following students:</p><ol>'
            .'<li>ABRENICA, Patricia Mae L.</li><li>Student No. '.$ben->student->student_number.'</li></ol>');
        $pdf->render();
        $path = tempnam(sys_get_temp_dir(), 'letter').'.pdf';
        file_put_contents($path, $pdf->output());
        $found = $this->actingAs($this->coordinator)->post("/api/v1/hosts/{$this->host->id}/endorsements/scan", [
            'file' => new UploadedFile($path, 'letter.pdf', 'application/pdf', null, true),
            'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id,
        ], ['Accept' => 'application/json'])->assertOk()->assertJsonPath('text_found', true)->json('student_ids');
        $this->assertEqualsCanonicalizing([$ana->id, $ben->id], $found); // Carl is not named
        $this->assertDatabaseCount('endorsements', 0); // reading saves nothing
        @unlink($path);
    }

    public function test_students_cannot_upload_the_letter_and_earlier_uploads_do_not_count(): void
    {
        $ana = $this->placed();
        $requirement = $this->term->requirements()->sole();
        $this->actingAs($ana->student->user)->post("/api/v1/enrollments/{$ana->id}/requirements", ['requirement_id' => $requirement->id,
            'file' => UploadedFile::fake()->create('mine.pdf', 20, 'application/pdf')], ['Accept' => 'application/json'])
            ->assertUnprocessable()->assertJsonPath('message', 'Your coordinator uploads this letter for your group. You do not need to upload it.');
        $this->assertNull($this->endorsementOf($ana));
    }

    public function test_coordinators_see_only_their_program_and_deans_read_only(): void
    {
        $ana = $this->placed();
        $id = $this->upload([$ana])->assertCreated()->json('data.id');

        $other = User::factory()->withRole(Role::Coordinator)->create();
        $other->programs()->attach(ProgramTerm::factory()->create()->program_id);
        $this->actingAs($other)->getJson('/api/v1/endorsements')->assertOk()->assertJsonCount(0, 'data');
        $this->get("/api/v1/endorsements/{$id}/file")->assertNotFound();
        $this->deleteJson("/api/v1/endorsements/{$id}")->assertNotFound();
        $this->postJson("/api/v1/endorsements/{$id}/update", ['received_by' => 'X', 'received_on' => '2026-11-16', 'student_enrollment_ids' => [$ana->id]])->assertNotFound();

        // A dean assigned to the program sees it and can open the file, but is never treated as a coordinator.
        $dean = User::factory()->withRole(Role::Dean)->create();
        $dean->programs()->attach($this->term->program_id);
        $this->actingAs($dean)->getJson('/api/v1/endorsements')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.host.name', 'National Food Authority');
        $this->get("/api/v1/endorsements/{$id}/file")->assertOk();
        $this->deleteJson("/api/v1/endorsements/{$id}")->assertForbidden();
        $this->upload([$ana], $dean)->assertForbidden();
    }

    public function test_supervisors_see_endorsed_students_of_their_hosts_without_the_file(): void
    {
        $ana = $this->placed();
        $id = $this->upload([$ana])->assertCreated()->json('data.id');
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $supervisor->hostEstablishments()->attach($this->host->id);
        $this->actingAs($supervisor)->getJson('/api/v1/endorsed-students')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.students.0.id', $ana->id)->assertJsonMissingPath('data.0.file_name');
        $this->get("/api/v1/endorsements/{$id}/file")->assertNotFound();
        $this->actingAs(User::factory()->withRole(Role::Supervisor)->create())->getJson('/api/v1/endorsed-students')->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_test_companies_and_missing_records_get_plain_messages(): void
    {
        $test = HostEstablishment::factory()->create(['is_synthetic' => true]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $test->id, 'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id, 'capacity' => 1]);
        $this->actingAs($this->coordinator)->getJson("/api/v1/hosts/{$test->id}/endorsement-options")
            ->assertUnprocessable()->assertJsonPath('message', 'This company is test data. Turn the Test data switch on to practise endorsement letters with it.');
        // With the Test data switch on, a test company can be practised with.
        $this->getJson("/api/v1/hosts/{$test->id}/endorsement-options?include_synthetic=1")->assertOk();
        // A record that does not exist never shows "No query results for model [...]".
        $this->deleteJson('/api/v1/endorsements/999999')->assertNotFound()
            ->assertJsonPath('message', 'This record was not found. It may have been removed, or it is not available to you.');
    }

    public function test_a_test_company_takes_test_students_of_test_semesters_but_never_real_students(): void
    {
        $test = HostEstablishment::factory()->create(['is_synthetic' => true]);
        $batch = $this->practiceBatch();
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $test->id, 'program_id' => $batch->program_id, 'academic_term_id' => $batch->academic_term_id, 'capacity' => 5]);
        $real = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $practice = StudentEnrollment::factory()->create(['program_term_id' => $batch->id, 'is_synthetic' => true]);
        $options = $this->actingAs($this->coordinator)->getJson("/api/v1/hosts/{$test->id}/endorsement-options?include_synthetic=1&program_id={$batch->program_id}&academic_term_id={$batch->academic_term_id}")->assertOk();
        $this->assertNotContains($this->term->academic_term_id, array_column($options->json('terms'), 'id'));
        $this->assertSame([$practice->id], array_column($options->json('students'), 'id'));
        $this->postLetter($test, $batch, [$real->id], true)->assertUnprocessable();
        $this->postLetter($test, $batch, [$practice->id], true)->assertCreated()->assertJsonCount(1, 'data.students');
    }

    public function test_students_placed_at_another_company_cannot_be_endorsed_here(): void
    {
        $elsewhere = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $other = HostEstablishment::factory()->create();
        $opportunity = Opportunity::factory()->create(['host_establishment_id' => $other->id, 'academic_term_id' => $this->term->academic_term_id]);
        Placement::factory()->create(['student_enrollment_id' => $elsewhere->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $other->id, 'status' => 'approved']);
        $this->upload([$elsewhere])->assertUnprocessable()->assertJsonValidationErrors('student_enrollment_ids');
        $this->upload([])->assertUnprocessable()->assertJsonValidationErrors('student_enrollment_ids');
        // Several students who are not placed yet, in one letter.
        $first = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $second = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $this->upload([$first, $second])->assertCreated()->assertJsonCount(2, 'data.students');
    }

    public function test_combined_requirement_rows_are_split_into_one_requirement_each(): void
    {
        $combined = RequirementType::factory()->create(['code' => 'dae-req-001', 'name' => 'Resume; Application Letter; Institutional Requirmeents', 'kind' => 'document']);
        DB::table('program_requirement_templates')->insert(['program_id' => $this->term->program_id, 'requirement_type_id' => $combined->id, 'is_required' => true, 'required_before_deployment' => true]);
        $this->term->requirements()->create(['requirement_type_id' => $combined->id, 'is_required' => true, 'required_before_deployment' => true]);

        $migration = require database_path('migrations/2026_11_24_000003_add_endorsements_and_split_combined_requirement.php');
        (fn () => $this->splitCombinedRequirements())->call($migration);

        $names = $this->term->requirements()->with('requirementType')->get()->pluck('requirementType.name')->all();
        $this->assertEqualsCanonicalizing(['Endorsement Letter', 'Resume', 'Application Letter', 'Institutional Requirements'], $names);
        $this->assertFalse((bool) $combined->fresh()->is_active);
        $this->assertSame(3, DB::table('program_requirement_templates')->where('program_id', $this->term->program_id)->count());
    }

    public function test_rotation_students_placed_at_another_station_can_still_be_endorsed(): void
    {
        $this->term->program->update(['code' => 'BSCRIM']);
        $rotating = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $station = HostEstablishment::factory()->create();
        $opportunity = Opportunity::factory()->create(['host_establishment_id' => $station->id, 'academic_term_id' => $this->term->academic_term_id]);
        Placement::factory()->create(['student_enrollment_id' => $rotating->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $station->id, 'status' => 'approved']);
        $this->upload([$rotating])->assertCreated()->assertJsonCount(1, 'data.students');
    }

    public function test_real_data_never_reads_test_students(): void
    {
        $testTerm = AcademicTerm::factory()->create(['is_synthetic' => true]);
        $testBatch = ProgramTerm::factory()->create(['program_id' => $this->term->program_id, 'academic_term_id' => $testTerm->id]);
        $tester = StudentEnrollment::factory()->create(['program_term_id' => $testBatch->id]);
        $tester->forceFill(['is_synthetic' => true])->save();
        $pdf = new Dompdf;
        $pdf->loadHtml('<p>We endorse:</p><p>Student No. '.$tester->student->student_number.'</p>');
        $pdf->render();
        $path = tempnam(sys_get_temp_dir(), 'letter').'.pdf';
        file_put_contents($path, $pdf->output());
        $result = $this->actingAs($this->coordinator)->post("/api/v1/hosts/{$this->host->id}/endorsements/scan", [
            'file' => new UploadedFile($path, 'letter.pdf', 'application/pdf', null, true),
            'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id,
        ], ['Accept' => 'application/json'])->assertOk();
        // Real data does not look at test data at all: the test student is not found, not ticked, not mentioned.
        $this->assertSame([], $result->json('student_ids'));
        $this->assertSame([], $result->json('found'));
        $this->assertNull($result->json('test_students_named'));
        @unlink($path);
    }

    public function test_a_stored_number_with_letters_is_found_by_its_digits(): void
    {
        $student = $this->placed();
        $student->student->update(['student_number' => 'T-146140']);
        $student->student->user->update(['name' => 'Zed Unmatched Name']);
        $pdf = new Dompdf;
        $pdf->loadHtml('<p>We endorse:</p><table><tr><td>1</td><td>Someone Else</td><td>146140</td></tr></table>');
        $pdf->render();
        $path = tempnam(sys_get_temp_dir(), 'letter').'.pdf';
        file_put_contents($path, $pdf->output());
        $result = $this->actingAs($this->coordinator)->post("/api/v1/hosts/{$this->host->id}/endorsements/scan", [
            'file' => new UploadedFile($path, 'letter.pdf', 'application/pdf', null, true),
            'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id,
        ], ['Accept' => 'application/json'])->assertOk();
        $this->assertSame([$student->id], $result->json('student_ids'));
        $this->assertSame([], $result->json('unknown_student_ids'));
        @unlink($path);
    }

    private function scanFile(string $path, string $name, string $mime): TestResponse
    {
        return $this->actingAs($this->coordinator)->post("/api/v1/hosts/{$this->host->id}/endorsements/scan", [
            'file' => new UploadedFile($path, $name, $mime, null, true),
            'program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id,
        ], ['Accept' => 'application/json'])->assertOk();
    }

    public function test_a_word_letter_is_read(): void
    {
        $student = $this->placed();
        $student->student->user->update(['name' => 'Marites E Sample']);
        $path = tempnam(sys_get_temp_dir(), 'letter').'.docx';
        $zip = new \ZipArchive;
        $zip->open($path, \ZipArchive::CREATE);
        $zip->addFromString('word/document.xml', '<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Endorsed students:</w:t></w:r></w:p>'
            .'<w:tbl><w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>SAMPLE, MARITES E.</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
        $zip->close();
        $this->assertSame([$student->id], $this->scanFile($path, 'letter.docx', 'application/zip')->json('student_ids'));
        @unlink($path);
    }

    public function test_a_glued_initial_still_matches_but_a_different_initial_does_not(): void
    {
        [$nena, $rico] = [$this->placed(), $this->placed()];
        $nena->student->user->update(['name' => 'Nena T Example']);
        $rico->student->user->update(['name' => 'Rico Paul C. Specimen']);
        $pdf = new Dompdf;
        // As a scan reads it: the initial glued to the first name; and a namesake with another middle initial.
        $pdf->loadHtml('<p>We endorse:</p><p>1. EXAMPLE, NENAT.</p><p>2. SPECIMEN, RICO PAUL G.</p>');
        $pdf->render();
        $path = tempnam(sys_get_temp_dir(), 'letter').'.pdf';
        file_put_contents($path, $pdf->output());
        $this->assertSame([$nena->id], $this->scanFile($path, 'letter.pdf', 'application/pdf')->json('student_ids'));
        @unlink($path);
    }
}
