<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PlacementListNotification;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** Final placement list: coordinators submit for their program and batch; the dean approves or returns it. */
class PlacementListSubmissionTest extends TestCase
{
    use LazilyRefreshDatabase;

    private int $program;

    private int $term;

    private User $coordinator;

    private User $colleague;

    private User $dean;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        Notification::fake();
        $programTerm = ProgramTerm::factory()->create();
        $this->program = $programTerm->program_id;
        $this->term = $programTerm->academic_term_id;
        $this->coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->coordinator->programs()->attach($this->program);
        $this->colleague = User::factory()->withRole(Role::Coordinator)->create(); // same program: shares the lists
        $this->colleague->programs()->attach($this->program);
        $this->dean = User::factory()->withRole(Role::Dean)->create();
        $this->dean->programs()->attach($this->program);
        // The list is made from saved placements: one student with an approved company.
        Placement::factory()->create(['student_enrollment_id' => StudentEnrollment::factory()->create(['program_term_id' => $programTerm->id])->id, 'status' => 'approved']);
    }

    private function submit(User $as, ?int $program = null, string $name = 'list.pdf', string $mime = 'application/pdf')
    {
        return $this->actingAs($as)->post('/api/v1/placement-lists', ['program_id' => $program ?? $this->program, 'academic_term_id' => $this->term,
            'file' => UploadedFile::fake()->create($name, 50, $mime), 'notes' => 'Final list'], ['Accept' => 'application/json']);
    }

    public function test_submit_notifies_the_dean_and_approval_notifies_every_coordinator_and_locks_the_batch(): void
    {
        $id = $this->submit($this->coordinator)->assertCreated()->assertJsonPath('data.version', 1)->assertJsonPath('data.status_label', 'Pending Dean Approval')->json('data.id');
        Notification::assertSentTo($this->dean, PlacementListNotification::class);
        $this->assertTrue(DB::table('audit_logs')->where('action', 'placement_list.submitted')->exists());
        $this->actingAs($this->colleague)->getJson("/api/v1/placement-lists/batch?academic_term_id={$this->term}")->assertOk()
            ->assertJsonPath('status_label', 'Pending Dean Approval')->assertJsonPath('can_submit', false)->assertJsonCount(1, 'versions');

        $this->actingAs($this->dean)->getJson('/api/v1/placement-lists?tab=pending')->assertOk()->assertJsonPath('data.0.can_review', true);
        $this->postJson("/api/v1/placement-lists/$id/approve")->assertOk()->assertJsonPath('data.status_label', 'Approved');
        Notification::assertSentTo([$this->coordinator, $this->colleague], PlacementListNotification::class);
        $this->postJson("/api/v1/placement-lists/$id/approve")->assertStatus(409);
        $this->actingAs($this->dean)->getJson('/api/v1/placement-lists?tab=history')->assertJsonCount(1, 'data');
    }

    public function test_returned_list_allows_a_new_version_and_return_needs_remarks(): void
    {
        $id = $this->submit($this->coordinator)->json('data.id');
        $this->actingAs($this->dean)->postJson("/api/v1/placement-lists/$id/return", [])->assertUnprocessable()->assertJsonValidationErrors('remarks');
        $this->postJson("/api/v1/placement-lists/$id/return", ['remarks' => 'Add the start dates'])->assertOk()->assertJsonPath('data.status_label', 'Returned for Revision');
        Notification::assertSentTo($this->colleague, PlacementListNotification::class, fn ($n) => str_contains($n->body, 'Add the start dates'));
        $this->submit($this->colleague, null, 'list.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
            ->assertCreated()->assertJsonPath('data.version', 2);
        $this->assertSame('returned', DB::table('placement_list_submissions')->where('id', $id)->value('status')); // history kept
    }

    public function test_second_upload_while_pending_and_upload_after_approval_are_blocked(): void
    {
        $id = $this->submit($this->coordinator)->assertCreated()->json('data.id');
        $this->submit($this->colleague)->assertStatus(409);
        $this->actingAs($this->dean)->postJson("/api/v1/placement-lists/$id/approve")->assertOk();
        $this->submit($this->coordinator)->assertStatus(409);
        $this->assertSame(1, DB::table('placement_list_submissions')->count());
    }

    public function test_only_pdf_docx_and_xlsx_up_to_10_mb(): void
    {
        $this->submit($this->coordinator, null, 'list.jpg', 'image/jpeg')->assertUnprocessable()->assertJsonValidationErrors('file');
        $this->actingAs($this->coordinator)->post('/api/v1/placement-lists', ['program_id' => $this->program, 'academic_term_id' => $this->term,
            'file' => UploadedFile::fake()->create('big.pdf', 10241, 'application/pdf')], ['Accept' => 'application/json'])->assertUnprocessable();
        $this->submit($this->coordinator, null, 'list.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')->assertCreated();
    }

    public function test_a_coordinator_cannot_see_or_submit_for_another_program(): void
    {
        $other = Program::factory()->create();
        $this->submit($this->coordinator, $other->id)->assertForbidden();
        $this->actingAs($this->coordinator)->getJson("/api/v1/placement-lists/batch?program_id={$other->id}&academic_term_id={$this->term}")->assertForbidden();
        $foreign = User::factory()->withRole(Role::Coordinator)->create();
        $foreign->programs()->attach($other->id);
        $id = $this->submit($this->coordinator)->json('data.id');
        $this->actingAs($foreign)->getJson('/api/v1/placement-lists?tab=pending')->assertOk()->assertJsonCount(0, 'data');
        $otherDean = User::factory()->withRole(Role::Dean)->create();
        $otherDean->programs()->attach($other->id);
        $this->actingAs($otherDean)->postJson("/api/v1/placement-lists/$id/approve")->assertForbidden();
        $this->actingAs($this->coordinator)->postJson("/api/v1/placement-lists/$id/approve")->assertForbidden(); // coordinators do not approve
    }

    public function test_download_route_rejects_unauthorized_users_and_admin_can_only_view(): void
    {
        $id = $this->submit($this->coordinator)->json('data.id');
        $this->actingAs($this->dean)->get("/api/v1/placement-lists/$id/file")->assertOk()->assertHeader('content-disposition');
        $this->actingAs($this->colleague)->get("/api/v1/placement-lists/$id/file?download=1")->assertOk();
        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin)->get("/api/v1/placement-lists/$id/file")->assertOk();
        $this->actingAs($admin)->postJson("/api/v1/placement-lists/$id/approve")->assertForbidden();
        $this->submit($admin)->assertForbidden();

        $foreign = User::factory()->withRole(Role::Coordinator)->create();
        $foreign->programs()->attach(Program::factory()->create()->id);
        foreach ([$foreign, User::factory()->withRole(Role::Student)->create(), User::factory()->withRole(Role::Supervisor)->create()] as $user) {
            $this->actingAs($user)->get("/api/v1/placement-lists/$id/file")->assertForbidden();
            $list = $this->actingAs($user)->getJson('/api/v1/placement-lists');
            $user->role === Role::Coordinator ? $list->assertOk()->assertJsonCount(0, 'data') : $list->assertForbidden();
        }
    }
}
