<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\EvaluationRubric;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Models\UserSignature;
use App\Services\Signatures;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/**
 * Deans, HTE supervisors and practicum coordinators save one signature; it is stored encrypted, only its owner can see
 * it, and the system puts it on the documents they authorize (evaluation form, approval slips).
 */
class SavedSignatureTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function png(int $shade = 40): string
    {
        $image = imagecreatetruecolor(120, 40);
        imagefilledrectangle($image, 0, 0, 119, 39, imagecolorallocate($image, 255, 255, 255));
        imageline($image, 5, 30, 110, 8, imagecolorallocate($image, 10, $shade, 110));
        ob_start();
        imagepng($image);

        return 'data:image/png;base64,'.base64_encode((string) ob_get_clean());
    }

    public function test_only_signing_roles_save_one_signature_and_only_the_owner_sees_it(): void
    {
        Storage::fake('local');
        foreach ([Role::Student, Role::Admin] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create())
                ->postJson('/api/v1/me/signature', ['signature' => $this->png()])->assertForbidden();
            $this->getJson('/api/v1/me/signature')->assertOk()->assertJsonPath('data.can_have', false);
            $this->get('/api/v1/me/signature/image')->assertNotFound();
        }
        $this->actingAs(User::factory()->withRole(Role::Dean)->create())
            ->postJson('/api/v1/me/signature', ['signature' => 'data:image/png;base64,'.base64_encode('not a picture')])->assertUnprocessable();

        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->actingAs($coordinator)->postJson('/api/v1/me/signature', ['signature' => $this->png()])->assertCreated();
        $this->getJson('/api/v1/me/signature')->assertJsonPath('data.has_signature', true)->assertJsonMissingPath('data.path');
        $image = $this->get('/api/v1/me/signature/image')->assertOk()->assertHeader('Content-Type', 'image/png');
        $this->assertStringContainsString('no-store', $image->headers->get('Cache-Control'));
        // Saved once: a second save needs an explicit replace, which keeps the old version for documents already signed.
        $this->postJson('/api/v1/me/signature', ['signature' => $this->png(90)])->assertStatus(409);
        $this->postJson('/api/v1/me/signature', ['signature' => $this->png(90), 'replace' => true])->assertCreated();
        $this->assertSame(2, UserSignature::where('user_id', $coordinator->id)->count());
        $this->assertSame(1, UserSignature::where('user_id', $coordinator->id)->whereNull('replaced_at')->count());
        $this->assertDatabaseHas('audit_logs', ['action' => 'signature.replaced', 'actor_id' => $coordinator->id]);

        // Encrypted at rest: the stored file is not the PNG.
        $stored = Storage::disk('local')->get(Signatures::current($coordinator)->path);
        $this->assertStringNotContainsString("\x89PNG", $stored);
        $this->assertStringNotContainsString(substr($this->png(90), 22, 40), $stored);
        // Another signing user sees only their own (here: none).
        $this->actingAs(User::factory()->withRole(Role::Dean)->create())->get('/api/v1/me/signature/image')->assertNotFound();
    }

    public function test_saved_signatures_go_on_the_evaluation_and_cannot_be_forged(): void
    {
        Storage::fake('local');
        $this->travelTo(now()->setDate(2026, 9, 19)->setTime(12, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create(['name' => 'Hannah Lagura']);
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-09-01', 'ends_on' => '2026-09-30']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $program = $placement->studentEnrollment->programTerm->program;
        $form = EvaluationRubric::with('criteria')->where('code', EvaluationRubric::STUDENT_FORM)->firstOrFail();
        $program->update(['evaluation_rubric_id' => $form->id]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create(['name' => 'Joe Coordinator']);
        $coordinator->programs()->attach($program->id);
        $scores = $form->criteria->map(fn ($c) => ['criterion_id' => $c->id, 'score' => 4])->values()->all();
        $url = "/api/v1/placements/{$placement->id}/evaluations";
        $this->actingAs($supervisor)->postJson('/api/v1/me/signature', ['signature' => $this->png()])->assertCreated();

        // A draft is not signed; anything signature-like sent by the client is ignored.
        $draft = $this->postJson($url, ['period' => 'Final', 'status' => 'draft', 'scores' => $scores,
            'details' => ['supervisor_signature' => $this->png(), 'coordinator_signature_id' => 1, 'coordinator_signed_by' => 'Someone']])->assertOk();
        $this->assertNull($draft->json('data.form_details.supervisor_signature_id'));
        $this->assertNull($draft->json('data.form_details.coordinator_signed_by'));
        $this->assertNull($draft->json('data.form_details.supervisor_signature'));
        $id = $draft->json('data.id');

        // Submitting applies the supervisor's saved signature by itself.
        $submitted = $this->postJson($url, ['period' => 'Final', 'status' => 'submitted', 'scores' => $scores])->assertOk();
        $this->assertSame(Signatures::current($supervisor)->id, $submitted->json('data.form_details.supervisor_signature_id'));
        $this->assertSame('Hannah Lagura', $submitted->json('data.form_details.supervisor_signed_by'));
        // The API never sends the image.
        $this->assertStringNotContainsString('data:image/png', $this->getJson($url)->getContent());

        // The coordinator signs with their saved signature; without one they are told to save it first.
        $this->actingAs($coordinator)->postJson("$url/$id/sign")->assertUnprocessable();
        $this->postJson('/api/v1/me/signature', ['signature' => $this->png(90)])->assertCreated();
        $this->postJson("$url/$id/sign")->assertOk()->assertJsonPath('data.signed_by', 'Joe Coordinator');
        $this->assertSame(Signatures::current($coordinator)->id, $placement->evaluations()->findOrFail($id)->form_details['coordinator_signature_id']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'evaluation.countersigned']);
        // Student and admin cannot sign; a coordinator of another program cannot reach it.
        $this->actingAs($placement->studentEnrollment->student->user)->postJson("$url/$id/sign")->assertForbidden();
        $this->actingAs(User::factory()->withRole(Role::Admin)->create())->postJson("$url/$id/sign")->assertForbidden();
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->postJson("$url/$id/sign")->assertNotFound();
        // The generated PDF still renders with both signatures.
        $this->actingAs($coordinator)->get("$url/$id/pdf")->assertOk()->assertHeader('Content-Type', 'application/pdf');
    }

    public function test_the_deans_saved_signature_goes_on_the_approval_slips(): void
    {
        Storage::fake('local');
        Notification::fake();
        $term = ProgramTerm::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($term->program_id);
        $dean = User::factory()->withRole(Role::Dean)->create();
        $dean->programs()->attach($term->program_id);
        $host = HostEstablishment::factory()->create();
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $term->program_id, 'academic_term_id' => $term->academic_term_id, 'capacity' => 5]);
        $this->actingAs($dean)->postJson('/api/v1/me/signature', ['signature' => $this->png()])->assertCreated();

        $this->actingAs($coordinator)->post('/api/v1/moas', ['file' => UploadedFile::fake()->create('moa.pdf', 20, 'application/pdf'),
            'host_establishment_id' => $host->id, 'reference_number' => 'UMTC-TEST-MOA-2030-001', 'status' => 'active',
            'effective_on' => '2026-07-01', 'expires_on' => '2029-07-01', 'program_ids' => [$term->program_id]], ['Accept' => 'application/json'])->assertCreated();
        $request = $this->actingAs($dean)->getJson('/api/v1/dean-approvals')->json('data.0.id');
        $this->get("/api/v1/dean-approvals/$request/slip")->assertNotFound(); // not approved yet
        $this->postJson("/api/v1/dean-approvals/$request/decide", ['decision' => 'approved'])->assertOk();
        $this->assertSame(Signatures::current($dean)->id, (int) DB::table('dean_approvals')->where('id', $request)->value('dean_signature_id'));
        $this->actingAs($coordinator)->get("/api/v1/dean-approvals/$request/slip")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->get("/api/v1/dean-approvals/$request/slip")->assertNotFound();

        Placement::factory()->create(['student_enrollment_id' => StudentEnrollment::factory()->create(['program_term_id' => $term->id])->id, 'status' => 'approved']);
        $list = $this->actingAs($coordinator)->post('/api/v1/placement-lists', ['program_id' => $term->program_id, 'academic_term_id' => $term->academic_term_id,
            'file' => UploadedFile::fake()->create('list.pdf', 50, 'application/pdf')], ['Accept' => 'application/json'])->assertCreated()->json('data.id');
        $this->actingAs($dean)->postJson("/api/v1/placement-lists/$list/approve")->assertOk();
        $this->assertSame(Signatures::current($dean)->id, (int) DB::table('placement_list_submissions')->where('id', $list)->value('reviewer_signature_id'));
        $this->actingAs($coordinator)->get("/api/v1/placement-lists/$list/slip")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->get("/api/v1/placement-lists/$list/slip")->assertForbidden();
    }
}
