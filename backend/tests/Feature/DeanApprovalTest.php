<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Services\Endorsements;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class DeanApprovalTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function people(): array
    {
        $term = ProgramTerm::factory()->create();
        $program = $term->program_id;
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        $dean = User::factory()->withRole(Role::Dean)->create();
        $dean->programs()->attach($program);
        $host = HostEstablishment::factory()->create();
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program, 'academic_term_id' => $term->academic_term_id, 'capacity' => 5]);

        return [$term, $program, $coordinator, $dean, $host];
    }

    public function test_an_agreement_waits_for_the_dean_and_becomes_active_when_approved(): void
    {
        Storage::fake('local');
        Notification::fake();
        [, $program, $coordinator, $dean, $host] = $this->people();
        $saved = $this->actingAs($coordinator)->post('/api/v1/moas', ['file' => UploadedFile::fake()->create('moa.pdf', 20, 'application/pdf'),
            'host_establishment_id' => $host->id, 'reference_number' => 'UMTC-BSA-MOA-2030-001', 'status' => 'active',
            'effective_on' => '2026-07-01', 'expires_on' => '2029-07-01', 'program_ids' => [$program]], ['Accept' => 'application/json'])
            ->assertCreated()->assertJsonPath('waiting_for_dean', true)->assertJsonPath('data.status', 'pending_signature')->json('data.id');
        Notification::assertSentTo($dean, PortalNotification::class);

        $request = $this->actingAs($dean)->getJson('/api/v1/dean-approvals')->assertOk()
            ->assertJsonPath('data.0.type', 'moa')->assertJsonPath('data.0.record.reference', 'UMTC-BSA-MOA-2030-001')->assertJsonPath('data.0.has_file', true)->json('data.0.id');
        $this->get("/api/v1/dean-approvals/$request/file")->assertOk();
        $this->postJson("/api/v1/dean-approvals/$request/decide", ['decision' => 'approved'])->assertOk()->assertJsonPath('effect', 'The agreement is now Active.');
        $this->assertSame('active', DB::table('moas')->where('id', $saved)->value('status'));
        $this->postJson("/api/v1/dean-approvals/$request/decide", ['decision' => 'returned', 'note' => 'x'])->assertStatus(409);
    }

    public function test_requests_saved_in_the_same_second_each_show_once_over_the_pages(): void
    {
        [, $program, $coordinator, $dean] = $this->people();
        $at = now()->startOfSecond();
        DB::table('dean_approvals')->insert(array_map(fn ($i) => ['program_id' => $program, 'type' => 'other', 'title' => "Request $i", 'details' => 'x',
            'requested_by' => $coordinator->id, 'status' => 'pending', 'is_synthetic' => false, 'created_at' => $at, 'updated_at' => $at], range(1, 28)));
        $seen = collect([1, 2, 3])->flatMap(fn ($page) => $this->actingAs($dean)->getJson("/api/v1/dean-approvals?page=$page")->assertOk()->json('data.*.id'));
        $this->assertSame(DB::table('dean_approvals')->orderByDesc('id')->pluck('id')->all(), $seen->all());
    }

    public function test_a_test_agreement_never_keeps_a_real_agreement_pending(): void
    {
        Storage::fake('local');
        Notification::fake();
        [, $program, $coordinator, $dean, $host] = $this->people();
        // An active test agreement for the same company and dates: it belongs to Test mode only.
        Moa::factory()->create(['host_establishment_id' => $host->id, 'status' => 'active', 'is_synthetic' => true,
            'effective_on' => '2026-01-01', 'expires_on' => '2030-01-01']);
        $saved = $this->actingAs($coordinator)->post('/api/v1/moas', ['file' => UploadedFile::fake()->create('moa.pdf', 20, 'application/pdf'),
            'host_establishment_id' => $host->id, 'reference_number' => 'UMTC-BSA-MOA-2031-001', 'status' => 'active',
            'effective_on' => '2026-07-01', 'expires_on' => '2029-07-01', 'program_ids' => [$program]], ['Accept' => 'application/json'])
            ->assertCreated()->json('data.id');
        $request = DB::table('dean_approvals')->where('moa_id', $saved)->value('id');
        $this->actingAs($dean)->postJson("/api/v1/dean-approvals/$request/decide", ['decision' => 'approved'])
            ->assertOk()->assertJsonPath('effect', 'The agreement is now Active.');
        $this->assertSame('active', DB::table('moas')->where('id', $saved)->value('status'));
        // The coordinator sees the Dean's approval slip on the agreement.
        $this->actingAs($coordinator)->getJson('/api/v1/moas')->assertOk()
            ->assertJsonPath('data.0.id', $saved)->assertJsonPath('data.0.dean_approval_id', $request);
        $this->get("/api/v1/dean-approvals/$request/slip")->assertOk();
    }

    public function test_an_endorsement_letter_counts_only_after_the_dean_approves_it(): void
    {
        Storage::fake('local');
        Notification::fake();
        [$term, , $coordinator, $dean, $host] = $this->people();
        $student = StudentEnrollment::factory()->create(['program_term_id' => $term->id]);
        $letter = $this->actingAs($coordinator)->post("/api/v1/hosts/{$host->id}/endorsements", ['program_id' => $term->program_id, 'academic_term_id' => $term->academic_term_id,
            'file' => UploadedFile::fake()->create('letter.pdf', 20, 'application/pdf'), 'received_by' => 'Ana Reyes', 'received_on' => now('Asia/Manila')->toDateString(),
            'student_enrollment_ids' => [$student->id]], ['Accept' => 'application/json'])->assertCreated()->assertJsonPath('data.dean_status', 'pending')->json('data.id');
        $this->assertNull(Endorsements::covering($student->id)); // waiting for the dean: not counted yet
        // ...but shown as "Waiting for the Dean", not "Not yet submitted".
        $this->assertArrayHasKey($student->id, Endorsements::waitingOn([$student->id]));
        $this->actingAs($coordinator)->getJson("/api/v1/enrollments/{$student->id}/requirements")
            ->assertOk()->assertJsonPath('endorsement', null)->assertJsonPath('endorsement_waiting_on', now('Asia/Manila')->toDateString());

        $request = $this->actingAs($dean)->getJson('/api/v1/dean-approvals')->assertJsonPath('data.0.type', 'endorsement')->json('data.0.id');
        $this->actingAs($coordinator)->deleteJson("/api/v1/dean-approvals/$request")->assertUnprocessable(); // a letter cannot be withdrawn
        $this->actingAs($dean)->postJson("/api/v1/dean-approvals/$request/decide", ['decision' => 'returned', 'note' => 'Wrong date'])->assertOk();
        $this->assertSame('returned', DB::table('endorsements')->where('id', $letter)->value('dean_status'));
        $this->assertSame([], Endorsements::waitingOn([$student->id])); // returned: no longer waiting
        // Corrected by the coordinator: it goes back to the dean; approved, it counts.
        $this->actingAs($coordinator)->post("/api/v1/endorsements/$letter/update", ['received_by' => 'Ana Reyes', 'received_on' => now('Asia/Manila')->toDateString(),
            'student_enrollment_ids' => [$student->id]], ['Accept' => 'application/json'])->assertOk()->assertJsonPath('data.dean_status', 'pending');
        $again = DB::table('dean_approvals')->where('endorsement_id', $letter)->where('status', 'pending')->value('id');
        $this->actingAs($dean)->postJson("/api/v1/dean-approvals/$again/decide", ['decision' => 'approved'])->assertOk();
        $this->assertSame($letter, Endorsements::covering($student->id)?->id);
        $this->actingAs($coordinator)->getJson("/api/v1/enrollments/{$student->id}/requirements")->assertJsonPath('endorsement_waiting_on', null);
    }

    public function test_deployment_starts_only_after_the_final_placement_list_is_approved(): void
    {
        Storage::fake('local');
        Notification::fake();
        [$term, $program, $coordinator, $dean] = $this->people();
        $placement = Placement::factory()->create(['status' => 'approved', 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => now('Asia/Manila')->subDay()->toDateString(), 'ends_on' => now('Asia/Manila')->addMonth()->toDateString()]);
        $placement->studentEnrollment->update(['program_term_id' => $term->id]);
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/start")->assertUnprocessable()
            ->assertJsonFragment(['message' => 'The Dean has not approved the final placement list for this batch yet. Submit it under Final Placement List, then start the deployment.']);

        $id = $this->post('/api/v1/placement-lists', ['program_id' => $program, 'academic_term_id' => $term->academic_term_id,
            'file' => UploadedFile::fake()->create('final.pdf', 20, 'application/pdf')], ['Accept' => 'application/json'])->assertCreated()->json('data.id');
        $this->actingAs($dean)->postJson("/api/v1/placement-lists/$id/approve")->assertOk();
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/start")->assertSuccessful();
    }

    public function test_dean_signed_copy_replaces_the_file_and_a_returned_agreement_is_resent_with_a_corrected_file(): void
    {
        Storage::fake('local');
        Notification::fake();
        [, $program, $coordinator, $dean, $host] = $this->people();
        $moa = $this->actingAs($coordinator)->post('/api/v1/moas', ['file' => UploadedFile::fake()->create('moa.pdf', 20, 'application/pdf'),
            'host_establishment_id' => $host->id, 'reference_number' => 'UMTC-BSA-MOA-2030-002', 'status' => 'active',
            'effective_on' => '2026-07-01', 'expires_on' => '2029-07-01', 'program_ids' => [$program]], ['Accept' => 'application/json'])->assertCreated()->json('data.id');
        $first = DB::table('dean_approvals')->where('moa_id', $moa)->value('id');
        $original = DB::table('moas')->where('id', $moa)->value('document_id');

        // Coordinator adds a supporting file while it waits; the dean returns it.
        $this->post("/api/v1/dean-approvals/$first/files", ['supporting' => [UploadedFile::fake()->create('id.jpg', 10, 'image/jpeg')]], ['Accept' => 'application/json'])->assertCreated();
        $this->actingAs($dean)->postJson("/api/v1/dean-approvals/$first/decide", ['decision' => 'returned', 'note' => 'Wrong page 2'])->assertOk();
        $this->actingAs($dean)->post("/api/v1/dean-approvals/$first/decide", ['decision' => 'returned', 'note' => 'x',
            'signed_file' => UploadedFile::fake()->create('s.pdf', 10, 'application/pdf')], ['Accept' => 'application/json'])->assertStatus(422); // signed copy only when approving

        // Coordinator re-sends with the corrected file in one step; it cannot be re-sent twice.
        $this->actingAs($coordinator)->getJson('/api/v1/dean-approvals?status=returned')->assertJsonPath('data.0.can_resend', true);
        $this->post("/api/v1/dean-approvals/$first/resend", [], ['Accept' => 'application/json'])->assertUnprocessable()->assertJsonValidationErrors('file');
        $second = $this->post("/api/v1/dean-approvals/$first/resend", ['file' => UploadedFile::fake()->create('fixed.pdf', 20, 'application/pdf'), 'note' => 'Page 2 fixed'],
            ['Accept' => 'application/json'])->assertCreated()->json('id');
        $this->post("/api/v1/dean-approvals/$first/resend", ['file' => UploadedFile::fake()->create('again.pdf', 20, 'application/pdf')], ['Accept' => 'application/json'])->assertStatus(409);
        $corrected = DB::table('moas')->where('id', $moa)->value('document_id');
        $this->assertNotSame($original, $corrected);
        $this->assertTrue(DB::table('moa_document_versions')->where('moa_id', $moa)->where('document_id', $original)->exists()); // kept, not deleted

        // The dean approves with the signed copy: it becomes the agreement's file and the agreement is Active.
        $this->actingAs($dean)->post("/api/v1/dean-approvals/$second/decide", ['decision' => 'approved',
            'signed_file' => UploadedFile::fake()->create('signed.pdf', 20, 'application/pdf')], ['Accept' => 'application/json'])->assertOk();
        $this->assertSame('active', DB::table('moas')->where('id', $moa)->value('status'));
        $signed = DB::table('dean_approval_files')->where('dean_approval_id', $second)->where('kind', 'signed')->value('document_id');
        $this->assertSame($signed, DB::table('moas')->where('id', $moa)->value('document_id'));
        $this->assertTrue(DB::table('moa_document_versions')->where('moa_id', $moa)->where('document_id', $corrected)->exists());
    }

    public function test_coordinator_sends_a_typed_document_with_its_files(): void
    {
        Storage::fake('local');
        Notification::fake();
        [, , $coordinator, $dean] = $this->people();
        $this->actingAs($coordinator)->post('/api/v1/dean-approvals', ['type' => 'document', 'title' => 'Final placement list'], ['Accept' => 'application/json'])
            ->assertUnprocessable()->assertJsonValidationErrors('supporting'); // files are required
        $id = $this->post('/api/v1/dean-approvals', ['type' => 'document', 'title' => 'Final placement list',
            'supporting' => [UploadedFile::fake()->create('list.docx', 10, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')]],
            ['Accept' => 'application/json'])->assertCreated()->json('id');
        Notification::assertSentTo($dean, PortalNotification::class);
        $this->actingAs($dean)->getJson('/api/v1/dean-approvals')->assertJsonPath('data.0.type_label', 'Document')
            ->assertJsonPath('data.0.title', 'Final placement list')->assertJsonCount(1, 'data.0.files');
        $this->postJson("/api/v1/dean-approvals/$id/decide", ['decision' => 'returned', 'note' => 'Add the second page'])->assertOk();
        $again = $this->actingAs($coordinator)->post("/api/v1/dean-approvals/$id/resend", ['file' => UploadedFile::fake()->create('list2.pdf', 10, 'application/pdf')],
            ['Accept' => 'application/json'])->assertCreated()->json('id');
        $this->assertSame('Final placement list', DB::table('dean_approvals')->where('id', $again)->value('title'));
    }
}
