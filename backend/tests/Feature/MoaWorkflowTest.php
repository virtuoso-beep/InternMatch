<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Program;
use App\Models\User;
use Dompdf\Dompdf;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class MoaWorkflowTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_registry_can_record_document_and_activate_explicit_program_coverage(): void
    {
        Storage::fake('local');
        $admin = User::factory()->withRole(Role::Admin)->create();
        $host = HostEstablishment::factory()->create();
        $program = Program::factory()->create();
        $payload = ['host_establishment_id' => $host->id, 'reference_number' => 'QA-MOA-001', 'status' => 'draft', 'effective_on' => '2026-09-01', 'expires_on' => '2027-03-01', 'is_institution_wide' => false, 'program_ids' => [$program->id]];
        $id = $this->actingAs($admin)->postJson('/api/v1/moas', $payload)->assertCreated()->json('data.id');
        $this->putJson('/api/v1/moas/'.$id, [...$payload, 'status' => 'active'])->assertUnprocessable();
        $this->postJson('/api/v1/moas/'.$id.'/document', ['file' => UploadedFile::fake()->create('agreement.pdf', 10, 'application/pdf')])->assertOk()->assertJsonMissingPath('data.document.path');
        $this->putJson('/api/v1/moas/'.$id, [...$payload, 'status' => 'active'])->assertOk();
        $this->get('/api/v1/moas/'.$id.'/document')->assertDownload('agreement.pdf');
        $this->assertTrue(Moa::findOrFail($id)->coversProgram($program->id));
        $this->postJson('/api/v1/moas/'.$id.'/document', ['file' => UploadedFile::fake()->create('replacement.pdf', 10, 'application/pdf')])->assertConflict();
        $this->postJson('/api/v1/moas', [...$payload, 'reference_number' => 'QA-NO-COVERAGE', 'program_ids' => []])->assertUnprocessable();
        $this->assertDatabaseCount('documents', 1);
        $this->assertDatabaseCount('audit_logs', 3);
    }

    public function test_edit_replaces_the_file_of_an_active_agreement_and_keeps_the_old_one(): void
    {
        Storage::fake('local');
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $program = Program::factory()->create();
        $coordinator->programs()->attach($program);
        $host = HostEstablishment::factory()->create();
        // A coordinator sees a company through its capacity for the coordinator's program.
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => AcademicTerm::factory()->create()->id, 'capacity' => 3]);
        $payload = ['host_establishment_id' => $host->id, 'reference_number' => 'QA-MOA-REPLACE', 'status' => 'draft', 'effective_on' => '2026-09-01', 'expires_on' => '2027-03-01', 'is_institution_wide' => false, 'program_ids' => [$program->id]];
        $id = $this->actingAs($coordinator)->postJson('/api/v1/moas', $payload)->assertCreated()->json('data.id');
        $this->postJson("/api/v1/moas/$id/document", ['file' => UploadedFile::fake()->create('first.pdf', 10, 'application/pdf')])->assertOk();
        $this->putJson("/api/v1/moas/$id", [...$payload, 'status' => 'active'])->assertOk();

        $this->postJson("/api/v1/moas/$id/replace-document", ['file' => UploadedFile::fake()->create('corrected.pdf', 12, 'application/pdf')])
            ->assertOk()->assertJsonPath('data.document.original_name', 'corrected.pdf')->assertJsonPath('data.document_versions_count', 1);
        $this->get("/api/v1/moas/$id/document")->assertDownload('corrected.pdf');
        $versions = $this->getJson("/api/v1/moas/$id/versions")->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.original_name', 'first.pdf')->assertJsonPath('data.0.replaced_by', $coordinator->name)->json('data');
        $this->get("/api/v1/moas/$id/versions/{$versions[0]['id']}")->assertDownload('first.pdf');
        $this->assertDatabaseHas('audit_logs', ['action' => 'moa.document_replaced']);
        $this->assertDatabaseCount('documents', 2);

        // Only files that really were this agreement's can be downloaded; other roles and programs are refused.
        $this->get("/api/v1/moas/$id/versions/999999")->assertNotFound();
        $this->postJson("/api/v1/moas/$id/replace-document", ['file' => UploadedFile::fake()->create('virus.exe', 10)])->assertUnprocessable();
        // Agreements are PDFs only.
        $this->postJson("/api/v1/moas/$id/replace-document", ['file' => UploadedFile::fake()->create('agreement.docx', 10, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])->assertUnprocessable();
        $outsider = User::factory()->withRole(Role::Coordinator)->create();
        $outsider->programs()->attach(Program::factory()->create());
        $this->actingAs($outsider)->postJson("/api/v1/moas/$id/replace-document", ['file' => UploadedFile::fake()->create('x.pdf', 10, 'application/pdf')])->assertNotFound();
        $this->actingAs($outsider)->getJson("/api/v1/moas/$id/versions")->assertNotFound();
    }

    public function test_adding_an_agreement_reads_the_pdf_then_saves_it_with_its_file(): void
    {
        Storage::fake('local');
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $program = Program::factory()->create(['code' => 'BSA', 'name' => 'Bachelor of Science in Accountancy']);
        $coordinator->programs()->attach($program);
        $host = HostEstablishment::factory()->create(['name' => 'AURELIO-YAP AND SOLAS LAW AND ACCOUNTING']);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => AcademicTerm::factory()->create()->id, 'capacity' => 3]);
        $pdf = new Dompdf;
        $pdf->loadHtml('<h1>MEMORANDUM OF AGREEMENT</h1><p>MOA No. UMTC-BSA-MOA-2030-001</p><table>'
            .'<tr><td>Host Training Establishment</td><td>Aurelio-Yap and Solas Law and Accounting (HTE-001)</td></tr>'
            .'<tr><td>Program Covered</td><td>Bachelor of Science in Accountancy (BSA)</td></tr>'
            .'<tr><td>Effective Date</td><td>July 1, 2026</td></tr><tr><td>Valid Until</td><td>July 1, 2029</td></tr></table>');
        $pdf->render();
        $path = tempnam(sys_get_temp_dir(), 'moa').'.pdf';
        file_put_contents($path, $pdf->output());
        $file = fn () => new UploadedFile($path, 'moa-2030-001.pdf', 'application/pdf', null, true);

        $scan = $this->actingAs($coordinator)->post('/api/v1/moas/scan', ['file' => $file()], ['Accept' => 'application/json'])->assertOk()->json('data');
        $this->assertSame('UMTC-BSA-MOA-2030-001', $scan['reference_number']);
        $this->assertSame($host->id, $scan['host_establishment_id']);
        $this->assertSame('2026-07-01', $scan['effective_on']);
        $this->assertSame('2029-07-01', $scan['expires_on']);
        $this->assertSame([$program->id], $scan['program_ids']);
        $this->assertDatabaseCount('moas', 0); // reading saves nothing

        // Confirmed: the details and the PDF are saved together, already active.
        $this->post('/api/v1/moas', ['file' => $file(), 'host_establishment_id' => $host->id, 'reference_number' => $scan['reference_number'], 'status' => 'active',
            'effective_on' => $scan['effective_on'], 'expires_on' => $scan['expires_on'], 'program_ids' => $scan['program_ids']], ['Accept' => 'application/json'])
            ->assertCreated()->assertJsonPath('data.document.original_name', 'moa-2030-001.pdf')->assertJsonPath('data.status', 'active');
        // The same reference again is refused; a Word file is refused; nothing extra is stored.
        $this->post('/api/v1/moas', ['file' => $file(), 'host_establishment_id' => $host->id, 'reference_number' => 'UMTC-BSA-MOA-2030-001', 'status' => 'draft', 'program_ids' => [$program->id]], ['Accept' => 'application/json'])->assertUnprocessable();
        $this->post('/api/v1/moas/scan', ['file' => UploadedFile::fake()->create('moa.docx', 10, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')], ['Accept' => 'application/json'])->assertUnprocessable();
        $this->assertDatabaseCount('documents', 1);
        $this->assertCount(1, Storage::disk('local')->allFiles('agreements'));
        @unlink($path);
    }

    public function test_ched_style_details_table_is_read_and_missing_details_stay_blank(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $program = Program::factory()->create(['code' => 'BSCRIM', 'name' => 'BS Criminology']);
        $coordinator->programs()->attach($program);
        $male = HostEstablishment::factory()->create(['name' => 'Tagum City Jail - Male Dormitory (BJMP)']);
        $female = HostEstablishment::factory()->create(['name' => 'Tagum City Jail - Female Dormitory (BJMP)']);
        foreach ([$male, $female] as $host) {
            Moa::factory()->create(['host_establishment_id' => $host->id, 'reference_number' => 'OLD-'.$host->id, 'effective_on' => today()->subYear(), 'expires_on' => today()->addYear()])->programs()->attach($program);
        }
        // No MOA number and dates with only a month and year, as in the real CHED-style agreements.
        $pdf = new Dompdf;
        $pdf->loadHtml('<p>Memorandum of Agreement</p><table>'
            .'<tr><td>University and Its Implementing Office</td><td>UM Tagum College (UMTC)</td></tr>'
            .'<tr><td>Partner Institution and Its Implementing Office</td><td>Tagum City Jail - Female Dormitory (BJMP) – Jail Management</td></tr>'
            .'<tr><td>Commencement Date</td><td>August 2025</td></tr><tr><td>Completion Date</td><td>August 2028</td></tr></table>'
            .'<p>The ACADEMIC INSTITUTION offers the Bachelor of Science in Criminology (BSCRIM) program.</p>');
        $pdf->render();
        $path = tempnam(sys_get_temp_dir(), 'moa').'.pdf';
        file_put_contents($path, $pdf->output());

        $scan = $this->actingAs($coordinator)->post('/api/v1/moas/scan', ['file' => new UploadedFile($path, 'moa.pdf', 'application/pdf', null, true)], ['Accept' => 'application/json'])->assertOk()->json('data');
        $this->assertSame($female->id, $scan['host_establishment_id']); // not the Male Dormitory
        $this->assertSame([$program->id], $scan['program_ids']);
        $this->assertSame('2025-08-01', $scan['effective_on']);
        $this->assertSame('2028-08-01', $scan['expires_on']);
        $this->assertTrue($scan['dates_month_only']);
        $this->assertNull($scan['reference_number']); // not in the PDF: left blank, never invented
        $this->assertSame('OLD-'.$female->id, $scan['existing_agreement']['reference_number']);

        // A test-data agreement is never mentioned in Real data.
        Moa::where('reference_number', 'OLD-'.$female->id)->update(['is_synthetic' => true]);
        $again = $this->post('/api/v1/moas/scan', ['file' => new UploadedFile($path, 'moa.pdf', 'application/pdf', null, true)], ['Accept' => 'application/json'])->assertOk()->json('data');
        $this->assertNull($again['existing_agreement']);
        @unlink($path);
    }

    public function test_coordinator_cannot_view_foreign_program_agreements_on_a_shared_host(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $program = Program::factory()->create();
        $coordinator->programs()->attach($program);
        $host = HostEstablishment::factory()->create();
        $own = Moa::factory()->create(['host_establishment_id' => $host->id]);
        $own->programs()->attach($program);
        $other = Moa::factory()->create(['host_establishment_id' => $host->id]);
        $other->programs()->attach(Program::factory()->create());
        $this->actingAs($coordinator)->getJson('/api/v1/moas')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $own->id);
        $this->get('/api/v1/moas/'.$other->id.'/document')->assertNotFound();
        $this->putJson('/api/v1/moas/'.$other->id, [])->assertNotFound();
        $this->postJson('/api/v1/moas', ['host_establishment_id' => $host->id, 'reference_number' => 'QA-WIDE', 'status' => 'draft', 'is_institution_wide' => true, 'program_ids' => []])->assertUnprocessable(); // spec §5: programs must be listed
    }

    public function test_supervisor_can_only_view_their_own_companys_agreement(): void
    {
        Storage::fake('local');
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $host = HostEstablishment::factory()->create();
        $supervisor->hostEstablishments()->attach($host);
        $program = Program::factory()->create();
        $own = Moa::factory()->create(['host_establishment_id' => $host->id, 'status' => 'draft']);
        $own->programs()->attach($program);
        $payload = ['host_establishment_id' => $host->id, 'reference_number' => 'QA-DRAFT', 'status' => 'draft', 'is_institution_wide' => false, 'program_ids' => [$program->id]];
        // Agreements are recorded by the university: the supervisor sees their company's, but cannot add, edit or upload.
        $this->actingAs($supervisor)->getJson('/api/v1/moas')->assertOk()->assertJsonPath('data.0.id', $own->id);
        $this->postJson('/api/v1/moas', $payload)->assertForbidden();
        $this->putJson('/api/v1/moas/'.$own->id, $payload)->assertForbidden();
        $this->post('/api/v1/moas/'.$own->id.'/document', ['file' => UploadedFile::fake()->create('moa.pdf', 10, 'application/pdf')], ['Accept' => 'application/json'])->assertForbidden();
        $this->assertDatabaseMissing('moas', ['reference_number' => 'QA-DRAFT']);
        $other = Moa::factory()->create();
        $this->get('/api/v1/moas/'.$other->id.'/document')->assertNotFound();
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->getJson('/api/v1/moas')->assertForbidden();
    }

    public function test_spec_section_5_rejects_new_institution_wide_and_a_second_overlapping_active_moa(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        $host = HostEstablishment::factory()->create();
        $program = Program::factory()->create();
        $this->actingAs($admin)->postJson('/api/v1/moas', ['host_establishment_id' => $host->id, 'reference_number' => 'QA-WIDE-ADMIN', 'status' => 'draft', 'is_institution_wide' => true, 'program_ids' => []])
            ->assertUnprocessable();
        Storage::fake('local');
        Moa::factory()->create(['host_establishment_id' => $host->id, 'reference_number' => 'QA-CURRENT', 'status' => 'active', 'effective_on' => '2026-01-01', 'expires_on' => '2026-12-31'])
            ->programs()->attach($program);
        foreach (['QA-OVERLAP' => ['2026-06-01', '2027-05-31', 422], 'QA-RENEWAL' => ['2027-01-01', '2027-12-31', 200]] as $reference => [$from, $to, $expected]) {
            $draft = ['host_establishment_id' => $host->id, 'reference_number' => $reference, 'status' => 'draft', 'is_institution_wide' => false, 'program_ids' => [$program->id]];
            $id = $this->postJson('/api/v1/moas', $draft)->assertCreated()->json('data.id');
            $this->post('/api/v1/moas/'.$id.'/document', ['file' => UploadedFile::fake()->create('moa.pdf', 10, 'application/pdf')], ['Accept' => 'application/json'])->assertSuccessful();
            $response = $this->putJson('/api/v1/moas/'.$id, ['status' => 'active', 'effective_on' => $from, 'expires_on' => $to] + $draft)->assertStatus($expected);
            if ($expected === 422) {
                $this->assertStringContainsString('already has an active agreement (QA-CURRENT)', $response->json('message'));
            }
        }
        $this->assertSame(2, Moa::where('host_establishment_id', $host->id)->where('status', 'active')->count());
    }
}
