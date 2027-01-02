<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\InternshipPlaceProposal;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** A student proposes a company; the coordinator reviews it; the usual rules still apply before placement. */
class PlaceProposalTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function setupProposal(): array
    {
        $enrollment = StudentEnrollment::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);

        return [$enrollment, $coordinator, $enrollment->student->user];
    }

    private function details(array $override = []): array
    {
        return $override + ['company_name' => 'Rivera Accounting Office', 'address' => '12 Rizal Street', 'city' => 'Tagum City',
            'contact_name' => 'Ma. Rivera', 'contact_email' => 'hr@rivera.example.test', 'contact_phone' => '084 123 4567',
            'role_description' => 'Assist with bookkeeping and tax filing.', 'how_found' => 'Family friend'];
    }

    public function test_student_proposes_and_only_the_programs_coordinator_sees_it(): void
    {
        Storage::fake('local');
        [$enrollment, $coordinator, $student] = $this->setupProposal();
        $letter = UploadedFile::fake()->create('acceptance.pdf', 50, 'application/pdf');

        $id = $this->actingAs($student)->post("/api/v1/enrollments/{$enrollment->id}/place-proposals", $this->details() + ['attachment' => $letter],
            ['Accept' => 'application/json'])->assertCreated()->assertJsonPath('data.status', 'submitted')
            ->assertJsonPath('data.has_attachment', true)->assertJsonMissingPath('data.attachment_path')->json('data.id');
        $this->assertDatabaseHas('notifications', ['notifiable_id' => $coordinator->id]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'place_proposal.submitted', 'subject_id' => $id]);

        $this->actingAs($coordinator)->getJson('/api/v1/place-proposals')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.company_name', 'Rivera Accounting Office')->assertJsonPath('data.0.progress.stage', 'submitted');
        $this->get("/api/v1/place-proposals/{$id}/attachment")->assertOk()->assertDownload('acceptance.pdf');

        $outsider = User::factory()->withRole(Role::Coordinator)->create();
        $outsider->programs()->attach(StudentEnrollment::factory()->create()->programTerm->program_id);
        $this->actingAs($outsider)->getJson('/api/v1/place-proposals')->assertOk()->assertJsonCount(0, 'data');
        $this->postJson("/api/v1/place-proposals/{$id}/review", ['decision' => 'approve'])->assertNotFound();
        $this->actingAs(StudentEnrollment::factory()->create()->student->user)->get("/api/v1/place-proposals/{$id}/attachment")->assertNotFound();
    }

    public function test_more_information_resubmit_and_withdraw(): void
    {
        [$enrollment, $coordinator, $student] = $this->setupProposal();
        $id = $this->actingAs($student)->postJson("/api/v1/enrollments/{$enrollment->id}/place-proposals", $this->details())->json('data.id');

        $this->actingAs($coordinator)->postJson("/api/v1/place-proposals/{$id}/review", ['decision' => 'needs_info'])
            ->assertUnprocessable()->assertJsonValidationErrors('note');
        $this->postJson("/api/v1/place-proposals/{$id}/review", ['decision' => 'needs_info', 'note' => 'Add the HR contact e-mail.'])
            ->assertOk()->assertJsonPath('data.status', 'needs_info');
        $this->assertDatabaseHas('notifications', ['notifiable_id' => $student->id]);

        $this->actingAs($student)->postJson("/api/v1/place-proposals/{$id}/resubmit", $this->details(['contact_email' => 'jobs@rivera.example.test']))
            ->assertOk()->assertJsonPath('data.status', 'submitted')->assertJsonPath('data.contact_email', 'jobs@rivera.example.test');
        $this->postJson("/api/v1/place-proposals/{$id}/resubmit", $this->details())->assertConflict();
        $this->postJson("/api/v1/place-proposals/{$id}/withdraw")->assertNoContent();
        $this->assertSame('withdrawn', InternshipPlaceProposal::find($id)->status);
        $this->actingAs($coordinator)->postJson("/api/v1/place-proposals/{$id}/review", ['decision' => 'approve'])->assertConflict();
    }

    public function test_approval_follows_the_usual_rules_until_the_student_is_placed(): void
    {
        [$enrollment, $coordinator, $student] = $this->setupProposal();
        $program = $enrollment->programTerm->program_id;
        $id = $this->actingAs($student)->postJson("/api/v1/enrollments/{$enrollment->id}/place-proposals", $this->details())->json('data.id');
        $stage = fn () => $this->actingAs($coordinator)->getJson('/api/v1/place-proposals')->json('data.0.progress.stage');

        $this->actingAs($coordinator)->postJson("/api/v1/place-proposals/{$id}/review", ['decision' => 'approve'])->assertOk();
        $this->assertSame('add_host', $stage());
        $this->assertDatabaseCount('placements', 0); // approval alone never places anyone

        $this->postJson("/api/v1/place-proposals/{$id}/host", [])->assertUnprocessable()->assertJsonValidationErrors('capacity');
        $this->postJson("/api/v1/place-proposals/{$id}/host", ['capacity' => 2])->assertOk()->assertJsonPath('data.host.name', 'Rivera Accounting Office');
        $host = HostEstablishment::where('name', 'Rivera Accounting Office')->sole();
        $this->assertSame('Tagum City', $host->city);
        $this->assertDatabaseHas('host_program_capacity', ['host_establishment_id' => $host->id, 'program_id' => $program, 'capacity' => 2]);
        $this->assertSame('register_agreement', $stage());

        // Saving the company's slots made its opening automatically, so once the agreement is in, the student can be
        // placed (no separate "create opportunity" step).
        $opportunity = Opportunity::where('host_establishment_id', $host->id)->where('source_id', 'like', 'AUTO-%')->sole();
        Moa::factory()->create(['host_establishment_id' => $host->id])->programs()->attach($program);
        $this->assertSame('approve_placement', $stage());

        Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $host->id]);
        $this->assertSame('placed', $stage());
        $this->actingAs($student)->getJson("/api/v1/enrollments/{$enrollment->id}/place-proposals")->assertJsonPath('data.0.progress.placement_status', 'pending');
    }

    public function test_limits_duplicates_and_existing_hosts(): void
    {
        [$enrollment, $coordinator, $student] = $this->setupProposal();
        $this->actingAs($student);
        foreach (range(1, 3) as $n) {
            $this->postJson("/api/v1/enrollments/{$enrollment->id}/place-proposals", $this->details(['company_name' => "Company {$n}"]))->assertCreated();
        }
        $this->postJson("/api/v1/enrollments/{$enrollment->id}/place-proposals", $this->details())->assertUnprocessable();

        // An existing host with the same name is linked, never duplicated.
        $existing = HostEstablishment::factory()->create(['name' => 'Company 1']);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $existing->id, 'program_id' => $enrollment->programTerm->program_id, 'academic_term_id' => $enrollment->programTerm->academic_term_id, 'capacity' => 3]);
        $first = InternshipPlaceProposal::where('company_name', 'Company 1')->sole();
        $this->actingAs($coordinator)->postJson("/api/v1/place-proposals/{$first->id}/review", ['decision' => 'approve'])->assertOk();
        $this->postJson("/api/v1/place-proposals/{$first->id}/host", ['capacity' => 1])->assertUnprocessable()->assertJsonValidationErrors('host');
        $this->postJson("/api/v1/place-proposals/{$first->id}/host", ['host_establishment_id' => $existing->id])->assertOk()->assertJsonPath('data.host.id', $existing->id);
        $this->assertSame(1, HostEstablishment::where('name', 'Company 1')->count());

        // A student who already has a placement cannot propose another place.
        Placement::factory()->create(['student_enrollment_id' => $enrollment->id]);
        InternshipPlaceProposal::where('student_enrollment_id', $enrollment->id)->update(['status' => 'withdrawn']);
        $this->actingAs($student)->postJson("/api/v1/enrollments/{$enrollment->id}/place-proposals", $this->details(['company_name' => 'Late Co']))
            ->assertUnprocessable()->assertJsonPath('message', 'You already have a placement for this term. Ask your coordinator if you want to change it.');
    }

    public function test_coordinators_see_students_interests_in_their_programs(): void
    {
        [$enrollment, $coordinator] = $this->setupProposal();
        $opportunity = Opportunity::factory()->create(['title' => 'Audit Assistant']);
        $other = StudentEnrollment::factory()->create();
        foreach ([$enrollment, $other] as $record) {
            DB::table('opportunity_interests')->insert(['student_enrollment_id' => $record->id, 'opportunity_id' => $opportunity->id, 'expressed_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
        }
        $this->actingAs($coordinator)->getJson('/api/v1/opportunity-interests')->assertOk()->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.opportunity', 'Audit Assistant')->assertJsonPath('data.0.enrollment_id', $enrollment->id);
        $this->actingAs($enrollment->student->user)->getJson('/api/v1/opportunity-interests')->assertForbidden();
    }
}
