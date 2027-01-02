<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\ProgramTermRequirement;
use App\Models\Recommendation;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\CohortAllocation;
use App\Services\OpportunityEligibility;
use App\Services\RecommendationReview;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class CohortAllocationTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function fixture(): array
    {
        $enrollment = StudentEnrollment::factory()->create();
        $term = $enrollment->programTerm;
        $term->program->update(['required_ojt_hours' => 486]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($term->program_id);
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $opportunity = Opportunity::factory()->create(['academic_term_id' => $term->academic_term_id]);
        $opportunity->programs()->attach($term->program_id, ['capacity' => 1]);
        $supervisor->hostEstablishments()->attach($opportunity->host_establishment_id);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $opportunity->host_establishment_id, 'program_id' => $term->program_id, 'academic_term_id' => $term->academic_term_id, 'capacity' => 1]);
        $moa = Moa::factory()->create(['host_establishment_id' => $opportunity->host_establishment_id, 'status' => 'active', 'effective_on' => today()->subDay(), 'expires_on' => today()->addYear()]);
        $moa->programs()->attach($term->program_id);
        $requirement = ProgramTermRequirement::factory()->create(['program_term_id' => $term->id]);
        foreach ([$enrollment, StudentEnrollment::factory()->create(['program_term_id' => $term->id])] as $e) {
            DB::table('student_enrollments')->where('id', $e->id)->update(['academic_eligibility_confirmed' => true, 'eligibility_confirmed_by' => $coordinator->id, 'eligibility_confirmed_at' => now()]);
            RequirementSubmission::factory()->create(['student_enrollment_id' => $e->id, 'program_term_requirement_id' => $requirement->id, 'status' => 'approved']);
            $generation = (string) Str::uuid();
            DB::table('recommendation_generations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $e->id, 'created_by' => $coordinator->id, 'generated_at' => now()]);
            DB::table('recommendations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $e->id, 'opportunity_id' => $opportunity->id, 'similarity_score' => $e->id === $enrollment->id ? 0.9 : 0.8, 'distance_km' => 2, 'capacity_at_time' => 1, 'moa_status_at_time' => 'active', 'rank' => 1, 'ranking_method' => 'cosine_with_placement_criteria', 'snapshot' => '{}', 'generated_at' => now()]);
        }

        return [$enrollment, $coordinator, $supervisor, $opportunity, $requirement];
    }

    public function test_pending_approvals_selects_the_company_marked_suitable(): void
    {
        [$e, $coordinator] = $this->fixture();
        $e->programTerm->academicTerm->update(['is_active' => true]);
        $recommendation = Recommendation::where('student_enrollment_id', $e->id)->firstOrFail();
        $reason = 'Skills and location fit this internship.';
        $student = fn () => collect($this->actingAs($coordinator)->getJson('/api/v1/allocation')->assertOk()->json('students'))->firstWhere('id', $e->id);
        $this->assertSame([], $student()['reasons']);
        $this->assertNull($student()['suitable_opportunity_id']);
        RecommendationReview::record($coordinator, $recommendation, ['judgment' => 'suitable', 'reason' => $reason, 'confirm' => true]);
        $this->assertSame($recommendation->opportunity_id, $student()['suitable_opportunity_id']);
        $this->assertSame([$recommendation->opportunity_id], $student()['suitable_opportunity_ids']);
        // The newest judgment counts: a later "unsuitable" removes the pick.
        RecommendationReview::record($coordinator, $recommendation, ['judgment' => 'unsuitable', 'reason' => $reason, 'confirm' => true]);
        $this->assertNull($student()['suitable_opportunity_id']);
        $this->assertSame([], $student()['suitable_opportunity_ids']);
    }

    public function test_a_male_only_or_female_only_company_is_never_matched_or_approved_for_the_other_sex(): void
    {
        [$e, $coordinator, $supervisor, $opportunity] = $this->fixture();
        $e->programTerm->academicTerm->update(['is_active' => true]);
        $host = $opportunity->hostEstablishment;
        $eligibility = app(OpportunityEligibility::class);
        $host->update(['accepts_sex' => 'male']);
        $e->student->forceFill(['sex' => 'female'])->save();
        $this->assertNull($eligibility->inspect($e->fresh(), $opportunity->fresh()));
        // Old saved recommendations to that company are hidden from the review list.
        $this->actingAs($coordinator)->getJson('/api/v1/recommendation-reviews')->assertOk()
            ->assertJsonMissing(['student_enrollment_id' => $e->id]);
        // The proposal batch gives her no company, and approving it by hand is refused with a clear reason.
        $id = $this->postJson('/api/v1/program-terms/'.$e->program_term_id.'/allocation')->assertCreated()->json('id');
        $item = DB::table('placement_proposal_items')->where('placement_proposal_id', $id)->where('student_enrollment_id', $e->id)->first();
        $this->assertNull($item->opportunity_id);
        $decision = ['decision' => 'approve', 'opportunity_id' => $opportunity->id, 'reason' => 'Coordinator reviewed synthetic test eligibility.', 'supervisor_id' => $supervisor->id, 'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString()];
        $this->postJson("/api/v1/allocation-items/{$item->id}/decision", $decision)->assertStatus(422)
            ->assertJsonPath('message', $host->name.' accepts male students only. Choose another company.');
        // Sex not recorded: also not placed at a male-only company.
        $e->student->forceFill(['sex' => null])->save();
        $this->assertNull($eligibility->inspect($e->fresh(), $opportunity->fresh()));
        // A male student, or a company open to all, is fine.
        $e->student->forceFill(['sex' => 'male'])->save();
        $this->assertNotNull($eligibility->inspect($e->fresh(), $opportunity->fresh()));
        $host->update(['accepts_sex' => null]);
        $e->student->forceFill(['sex' => 'female'])->save();
        $this->assertNotNull($eligibility->inspect($e->fresh(), $opportunity->fresh()));
    }

    public function test_proposal_reserves_capacity_without_finalizing_and_only_scoped_coordinator_can_decide(): void
    {
        [$e, $coordinator, $supervisor] = $this->fixture();
        $url = '/api/v1/program-terms/'.$e->program_term_id.'/allocation';
        $this->actingAs(User::factory()->withRole(Role::Admin)->create())->postJson($url)->assertForbidden();
        $id = $this->actingAs($coordinator)->postJson($url)->assertCreated()->json('id');
        $this->assertDatabaseCount('placements', 0);
        $this->assertSame(1, DB::table('placement_proposal_items')->where('placement_proposal_id', $id)->whereNotNull('opportunity_id')->count());
        $item = DB::table('placement_proposal_items')->where('placement_proposal_id', $id)->where('student_enrollment_id', $e->id)->first();
        $decision = ['decision' => 'approve', 'reason' => 'Coordinator reviewed synthetic test eligibility.', 'supervisor_id' => $supervisor->id, 'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString()];
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->postJson('/api/v1/allocation-items/'.$item->id.'/decision', $decision)->assertForbidden();
        $this->actingAs($coordinator)->postJson('/api/v1/allocation-items/'.$item->id.'/decision', $decision)->assertOk()->assertJsonPath('data.status', 'approved');
        $this->postJson('/api/v1/allocation-items/'.$item->id.'/decision', $decision)->assertConflict();
        // Spec §2: a second coordinator on the same program is told who decided first.
        $colleague = User::factory()->withRole(Role::Coordinator)->create();
        $colleague->programs()->attach($e->programTerm->program_id);
        $message = $this->actingAs($colleague)->postJson('/api/v1/allocation-items/'.$item->id.'/decision', $decision)
            ->assertConflict()->json('message');
        $this->assertStringStartsWith('This case was already decided by '.$coordinator->name, $message);
        $this->assertDatabaseCount('placements', 1);
        $this->assertDatabaseCount('placement_decisions', 1);
        $this->assertDatabaseCount('notifications', 2);
    }

    public function test_final_decision_rechecks_latest_requirements_capacity_and_agreement(): void
    {
        [$e, $coordinator, $supervisor, $opportunity, $requirement] = $this->fixture();
        $id = $this->actingAs($coordinator)->postJson('/api/v1/program-terms/'.$e->program_term_id.'/allocation')->assertCreated()->json('id');
        $item = DB::table('placement_proposal_items')->where('placement_proposal_id', $id)->where('student_enrollment_id', $e->id)->first();
        $url = '/api/v1/allocation-items/'.$item->id.'/decision';
        $decision = ['decision' => 'approve', 'reason' => 'Synthetic test approval.', 'supervisor_id' => $supervisor->id, 'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString()];
        $revision = RequirementSubmission::factory()->create(['student_enrollment_id' => $e->id, 'program_term_requirement_id' => $requirement->id, 'revision' => 2, 'status' => 'submitted']);
        $this->postJson($url, $decision)->assertUnprocessable();
        $revision->update(['status' => 'approved']);
        $opportunity->programs()->updateExistingPivot($e->programTerm->program_id, ['capacity' => 0]);
        $this->postJson($url, $decision)->assertUnprocessable();
        $opportunity->programs()->updateExistingPivot($e->programTerm->program_id, ['capacity' => 1]);
        Moa::where('host_establishment_id', $opportunity->host_establishment_id)->update(['expires_on' => today()->addDay()]);
        $this->postJson($url, $decision)->assertUnprocessable();
        $this->assertDatabaseCount('placements', 0);
        $this->postJson($url, ['decision' => 'reject', 'reason' => 'Agreement does not cover placement.'])->assertOk();
        $this->assertDatabaseHas('placement_proposal_items', ['id' => $item->id, 'review_status' => 'rejected']);
    }

    public function test_unconfirmed_academic_eligibility_is_explicitly_unassigned_and_assessment_is_scoped(): void
    {
        [$e, $coordinator] = $this->fixture();
        DB::table('student_enrollments')->where('id', $e->id)->update(['academic_eligibility_confirmed' => null]);
        $this->actingAs($coordinator)->getJson('/api/v1/allocation')->assertOk()->assertJsonPath('students.0.academic_eligibility_confirmed', null);
        $id = $this->postJson('/api/v1/program-terms/'.$e->program_term_id.'/allocation')->assertCreated()->json('id');
        $this->assertDatabaseHas('placement_proposal_items', ['placement_proposal_id' => $id, 'student_enrollment_id' => $e->id, 'opportunity_id' => null]);
        $url = '/api/v1/enrollments/'.$e->id.'/academic-eligibility';
        $this->actingAs($e->student->user)->postJson($url, ['eligible' => true, 'reason' => 'Attempt own approval'])->assertForbidden();
        $this->actingAs($coordinator)->postJson($url, ['eligible' => true, 'reason' => 'Confirmed synthetic academic record.'])->assertNoContent();
        $this->assertDatabaseHas('student_enrollments', ['id' => $e->id, 'academic_eligibility_confirmed' => true, 'eligibility_confirmed_by' => $coordinator->id]);
    }

    public function test_pending_import_is_updated_in_place_after_normal_approval_checks(): void
    {
        [$e, $coordinator, $supervisor, $opportunity] = $this->fixture();
        $id = $this->actingAs($coordinator)->postJson('/api/v1/program-terms/'.$e->program_term_id.'/allocation')->assertCreated()->json('id');
        $item = DB::table('placement_proposal_items')->where('placement_proposal_id', $id)->where('student_enrollment_id', $e->id)->first();
        $placement = Placement::create(['student_enrollment_id' => $e->id, 'host_establishment_id' => $opportunity->host_establishment_id,
            'opportunity_id' => $opportunity->id, 'status' => 'pending', 'starts_on' => today(), 'placement_proposal_item_id' => $item->id]);
        $decision = ['decision' => 'approve', 'reason' => 'Reviewed the imported pending placement.', 'supervisor_id' => $supervisor->id,
            'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString()];
        $this->postJson('/api/v1/allocation-items/'.$item->id.'/decision', $decision)->assertOk()->assertJsonPath('data.id', $placement->id)->assertJsonPath('data.status', 'approved');
        $this->assertDatabaseCount('placements', 1);
    }

    public function test_coordinator_can_place_a_student_manually_without_recommendations(): void
    {
        [$e, $coordinator, $supervisor, $opportunity] = $this->fixture();
        DB::table('recommendations')->delete();
        DB::table('recommendation_generations')->delete();
        $batch = $this->actingAs($coordinator)->postJson('/api/v1/program-terms/'.$e->program_term_id.'/allocation')->assertCreated()->json('id');
        $place = ['opportunity_id' => $opportunity->id, 'supervisor_id' => $supervisor->id, 'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString(), 'reason' => 'Arranged with the company directly.'];

        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())->postJson('/api/v1/enrollments/'.$e->id.'/manual-placement', $place)->assertNotFound();
        $this->actingAs($coordinator)->postJson('/api/v1/enrollments/'.$e->id.'/manual-placement', $place)
            ->assertCreated()->assertJsonPath('data.status', 'approved')->assertJsonPath('data.opportunity_id', $opportunity->id);
        $this->assertDatabaseHas('placements', ['student_enrollment_id' => $e->id, 'supervisor_id' => $supervisor->id, 'status' => 'approved']);
        $this->assertDatabaseHas('placement_decisions', ['decision' => 'approve', 'reason' => 'Arranged with the company directly.']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'allocation.approve']);

        // The batch stays the batch; the manual placement is listed apart.
        $list = $this->getJson('/api/v1/allocation')->assertOk()->json('proposals');
        $this->assertSame($batch, collect($list)->first(fn ($p) => $p['source'] !== 'manual')['id']);
        $manual = collect($list)->firstWhere('source', 'manual');
        $this->assertSame('approved', $manual['items'][0]['review_status']);
        $this->assertSame($opportunity->title, $manual['items'][0]['opportunity_title']);

        // Placing the same student again is refused and leaves no extra record.
        $before = DB::table('placement_proposals')->count();
        $this->postJson('/api/v1/enrollments/'.$e->id.'/manual-placement', $place)->assertUnprocessable();
        $this->assertSame($before, DB::table('placement_proposals')->count());
        $this->assertDatabaseCount('placements', 1);
    }

    public function test_manual_placement_keeps_the_usual_checks(): void
    {
        [$e, $coordinator, $supervisor, $opportunity, $requirement] = $this->fixture();
        $place = ['opportunity_id' => $opportunity->id, 'supervisor_id' => $supervisor->id, 'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString(), 'reason' => 'Arranged with the company directly.'];
        $url = '/api/v1/enrollments/'.$e->id.'/manual-placement';

        // Supervisor not at this company.
        $other = User::factory()->withRole(Role::Supervisor)->create();
        $this->actingAs($coordinator)->postJson($url, ['supervisor_id' => $other->id] + $place)->assertUnprocessable();
        // Placement longer than the MOA.
        $this->postJson($url, ['ends_on' => today()->addYears(2)->toDateString()] + $place)->assertUnprocessable();
        // Requirement no longer approved.
        RequirementSubmission::factory()->create(['student_enrollment_id' => $e->id, 'program_term_requirement_id' => $requirement->id, 'revision' => 2, 'status' => 'submitted']);
        $this->postJson($url, $place)->assertUnprocessable();
        // Missing reason.
        $this->postJson($url, ['reason' => ''] + $place)->assertUnprocessable();

        $this->assertDatabaseCount('placements', 0);
        $this->assertDatabaseCount('placement_proposals', 0);
    }

    public function test_the_endorsement_letter_comes_before_placement(): void
    {
        Storage::fake('local');
        [$e, $coordinator, $supervisor, $opportunity] = $this->fixture();
        // A required endorsement letter, uploaded by the coordinator for a group before placement.
        $type = RequirementType::factory()->create(['name' => 'Endorsement Letter', 'coordinator_provided' => true]);
        ProgramTermRequirement::factory()->create(['program_term_id' => $e->program_term_id, 'requirement_type_id' => $type->id, 'is_required' => true, 'required_before_deployment' => true]);
        $place = ['opportunity_id' => $opportunity->id, 'supervisor_id' => $supervisor->id, 'starts_on' => today()->toDateString(), 'ends_on' => today()->addMonth()->toDateString(), 'reason' => 'Endorsed and accepted.'];

        $reasons = fn () => collect($this->actingAs($coordinator)->getJson('/api/v1/allocation')->assertOk()->json('students'))->firstWhere('id', $e->id)['reasons'];
        $this->assertSame(['Endorsement Letter requires approval or confirmed attendance.'], $reasons());
        $this->postJson('/api/v1/enrollments/'.$e->id.'/manual-placement', $place)->assertUnprocessable();

        // The coordinator uploads the letter (student not placed yet); the student becomes ready and can be placed.
        $this->post('/api/v1/hosts/'.$opportunity->host_establishment_id.'/endorsements', [
            'program_id' => $e->programTerm->program_id, 'academic_term_id' => $e->programTerm->academic_term_id,
            'file' => UploadedFile::fake()->create('endorsement.pdf', 80, 'application/pdf'), 'received_by' => 'HR Office', 'received_on' => today()->toDateString(),
            'student_enrollment_ids' => [$e->id],
        ], ['Accept' => 'application/json'])->assertCreated();
        $this->assertSame([], $reasons());
        $this->postJson('/api/v1/enrollments/'.$e->id.'/manual-placement', $place)->assertCreated();
    }

    public function test_a_judgment_still_counts_after_the_list_is_generated_again(): void
    {
        [$e, $coordinator] = $this->fixture();
        $e->programTerm->academicTerm->update(['is_active' => true]);
        $old = Recommendation::where('student_enrollment_id', $e->id)->firstOrFail();
        RecommendationReview::record($coordinator, $old, ['judgment' => 'suitable', 'reason' => 'Skills and location fit.', 'confirm' => true]);
        RecommendationReview::record($coordinator, $old, ['judgment' => 'unsuitable', 'reason' => 'Conflict at this company.', 'confirm' => true]);
        $generation = (string) Str::uuid();
        DB::table('recommendation_generations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $e->id, 'created_by' => $coordinator->id, 'generated_at' => now()]);
        $new = $old->replicate()->fill(['generation_id' => $generation]);
        $new->save();

        // The batch leaves the company out for this student only.
        $proposal = app(CohortAllocation::class)->generate($coordinator, $e->programTerm);
        $items = DB::table('placement_proposal_items')->where('placement_proposal_id', $proposal)->pluck('opportunity_id', 'student_enrollment_id');
        $this->assertNull($items[$e->id]);
        $this->assertCount(1, $items->filter());

        // The review list shows the company once, with the newest judgment first.
        $rows = collect($this->actingAs($coordinator)->getJson('/api/v1/recommendation-reviews')->assertOk()->json('data'))->where('student_name', $e->student->user->name)->values();
        $this->assertCount(1, $rows);
        $this->assertSame($new->id, $rows[0]['id']);
        $this->assertSame(['unsuitable', 'suitable'], array_column($rows[0]['history'], 'judgment'));

        // Judging the new list again replaces the earlier answer, also on Pending Approvals.
        RecommendationReview::record($coordinator, $new, ['judgment' => 'suitable', 'reason' => 'The conflict was settled.', 'confirm' => true]);
        $student = collect($this->getJson('/api/v1/allocation')->json('students'))->firstWhere('id', $e->id);
        $this->assertSame($old->opportunity_id, $student['suitable_opportunity_id']);
    }
}
