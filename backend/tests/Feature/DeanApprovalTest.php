<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\Program;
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

        $request = $this->actingAs($dean)->getJson('/api/v1/dean-approvals')->assertJsonPath('data.0.type', 'endorsement')->json('data.0.id');
        $this->actingAs($coordinator)->deleteJson("/api/v1/dean-approvals/$request")->assertUnprocessable(); // a letter cannot be withdrawn
        $this->actingAs($dean)->postJson("/api/v1/dean-approvals/$request/decide", ['decision' => 'returned', 'note' => 'Wrong date'])->assertOk();
        $this->assertSame('returned', DB::table('endorsements')->where('id', $letter)->value('dean_status'));
        // Corrected by the coordinator: it goes back to the dean; approved, it counts.
        $this->actingAs($coordinator)->post("/api/v1/endorsements/$letter/update", ['received_by' => 'Ana Reyes', 'received_on' => now('Asia/Manila')->toDateString(),
            'student_enrollment_ids' => [$student->id]], ['Accept' => 'application/json'])->assertOk()->assertJsonPath('data.dean_status', 'pending');
        $again = DB::table('dean_approvals')->where('endorsement_id', $letter)->where('status', 'pending')->value('id');
        $this->actingAs($dean)->postJson("/api/v1/dean-approvals/$again/decide", ['decision' => 'approved'])->assertOk();
        $this->assertSame($letter, Endorsements::covering($student->id)?->id);
    }

    public function test_deployment_starts_only_for_placements_in_an_approved_list(): void
    {
        Notification::fake();
        [$term, $program, $coordinator, $dean] = $this->people();
        $placement = Placement::factory()->create(['status' => 'approved', 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => now('Asia/Manila')->subDay()->toDateString(), 'ends_on' => now('Asia/Manila')->addMonth()->toDateString()]);
        $placement->studentEnrollment->update(['program_term_id' => $term->id]);
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/start")->assertUnprocessable()
            ->assertJsonFragment(['message' => 'The Dean has not approved this placement yet. Send the placement list from Dean Approvals, then start the deployment.']);

        $options = $this->getJson('/api/v1/dean-approvals/options')->assertOk()->json('terms');
        $this->assertSame(1, $options[0]['placements']);
        $id = $this->postJson('/api/v1/dean-approvals', ['type' => 'placement_list', 'program_id' => $program, 'academic_term_id' => $term->academic_term_id])->assertCreated()->json('id');
        $this->postJson('/api/v1/dean-approvals', ['type' => 'placement_list', 'program_id' => $program, 'academic_term_id' => $term->academic_term_id])->assertUnprocessable(); // already listed
        $this->actingAs($dean)->getJson('/api/v1/dean-approvals')->assertJsonPath('data.0.record.kind', 'placement_list')->assertJsonCount(1, 'data.0.record.placements');
        $this->postJson("/api/v1/dean-approvals/$id/decide", ['decision' => 'approved'])->assertOk();
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/start")->assertSuccessful();

        // Another program's dean sees nothing; students have no access.
        $other = User::factory()->withRole(Role::Dean)->create();
        $other->programs()->attach(Program::factory()->create());
        $this->actingAs($other)->getJson('/api/v1/dean-approvals?status=all')->assertOk()->assertJsonCount(0, 'data');
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->getJson('/api/v1/dean-approvals')->assertForbidden();
    }
}
