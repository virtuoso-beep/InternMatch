<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\SemanticEmbeddings;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * Pending Approvals batches: only students who still need placement are in a batch, a student's newest entry is
 * the one to decide (older ones are History), and the pre-batch check says whose recommendations need updating.
 */
class BatchCarryForwardTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** @return array{0: StudentEnrollment, 1: StudentEnrollment, 2: User} two students and their coordinator */
    private function fixture(): array
    {
        $first = StudentEnrollment::factory()->create(['year_level' => 3]);
        $term = $first->programTerm;
        $term->program->update(['required_ojt_hours' => 400]);
        $second = StudentEnrollment::factory()->create(['program_term_id' => $term->id, 'year_level' => 4]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($term->program_id);
        $opportunity = Opportunity::factory()->create(['academic_term_id' => $term->academic_term_id]);
        $opportunity->programs()->attach($term->program_id, ['capacity' => 2]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $opportunity->host_establishment_id, 'program_id' => $term->program_id, 'academic_term_id' => $term->academic_term_id, 'capacity' => 2]);
        Moa::factory()->create(['host_establishment_id' => $opportunity->host_establishment_id, 'effective_on' => today()->subDay(), 'expires_on' => today()->addYear()])->programs()->attach($term->program_id);
        foreach ([$first, $second] as $e) {
            $generation = (string) Str::uuid();
            DB::table('recommendation_generations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $e->id, 'created_by' => $coordinator->id, 'generated_at' => now()]);
            DB::table('recommendations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $e->id, 'opportunity_id' => $opportunity->id, 'similarity_score' => 0.8, 'distance_km' => 2, 'capacity_at_time' => 2, 'moa_status_at_time' => 'active', 'rank' => 1, 'ranking_method' => 'cosine_with_placement_criteria', 'snapshot' => '{}', 'generated_at' => now()]);
        }

        return [$first, $second, $coordinator];
    }

    public function test_a_new_batch_carries_unplaced_students_forward_and_leaves_placed_ones_out(): void
    {
        [$first, $second, $coordinator] = $this->fixture();
        $url = '/api/v1/program-terms/'.$first->program_term_id.'/allocation';
        $old = $this->actingAs($coordinator)->postJson($url)->assertCreated()->json('id');
        $this->assertSame(2, DB::table('placement_proposal_items')->where('placement_proposal_id', $old)->count());

        // The first student gets placed some other way: the next batch has only the student still to place.
        Placement::factory()->create(['status' => 'pending', 'student_enrollment_id' => $first->id]);
        $new = $this->postJson($url)->assertCreated()->json('id');
        $this->assertSame([$second->id], DB::table('placement_proposal_items')->where('placement_proposal_id', $new)->pluck('student_enrollment_id')->all());

        // The second student's entry in the older batch is History now and can no longer be decided.
        $stale = DB::table('placement_proposal_items')->where('placement_proposal_id', $old)->where('student_enrollment_id', $second->id)->value('id');
        $this->postJson("/api/v1/allocation-items/{$stale}/decision", ['decision' => 'reject', 'reason' => 'Trying an old entry.'])
            ->assertConflict()->assertJsonPath('message', 'A newer batch replaced this suggestion. Decide the student from the current list.');
        $items = collect($this->getJson('/api/v1/allocation')->assertOk()->json('proposals'))->flatMap(fn ($p) => $p['items']);
        $this->assertTrue($items->firstWhere('id', $stale)['superseded']);
        $this->assertSame(4, $items->firstWhere('student_enrollment_id', $second->id)['year_level']);
    }

    public function test_the_pre_batch_check_lists_students_needing_placement_highest_year_first(): void
    {
        [$first, $second, $coordinator] = $this->fixture();
        $rows = $this->actingAs($coordinator)->getJson('/api/v1/program-terms/'.$first->program_term_id.'/recommendation-status')->assertOk()->json('data');
        $this->assertSame([$second->id, $first->id], array_column($rows, 'id'));
        // Neither student has saved skills yet, so neither can get recommendations from a batch.
        $this->assertSame(['no_skills', 'no_skills'], array_column($rows, 'state'));
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create())
            ->getJson('/api/v1/program-terms/'.$first->program_term_id.'/recommendation-status')->assertForbidden();
    }

    public function test_an_internship_with_no_listed_skills_is_still_matched_on_its_text(): void
    {
        $opportunity = Opportunity::factory()->create(['title' => 'Bookkeeping assistant', 'tasks' => 'Record daily sales.']);
        $this->assertSame(0, $opportunity->competencies()->count());
        // Its matching text is the title, description and tasks, so it is never left out for having no skills.
        $this->assertStringContainsString('Bookkeeping assistant', app(SemanticEmbeddings::class)->source($opportunity));
    }

    public function test_the_student_list_says_why_it_is_empty_and_whether_it_is_current(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $this->actingAs($enrollment->student->user)->getJson("/api/v1/enrollments/{$enrollment->id}/recommendations")->assertOk()
            ->assertJsonPath('freshness.state', 'no_skills')
            ->assertJsonPath('why_empty.0', 'No internship has been published for your program this semester yet. Check again later.');
    }
}
