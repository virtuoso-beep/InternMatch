<?php

namespace Tests\Feature;

use App\Jobs\RefreshSemanticEmbedding;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\StudentCompetency;
use App\Models\StudentEnrollment;
use App\Services\OpportunityEligibility;
use App\Services\RecommendationFreshness;
use App\Services\SemanticEmbeddings;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/** Recommendation lists are made and kept current on their own; nobody has to press "Generate". */
class AutoRecommendationsTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function context(): array
    {
        $this->freezeSecond(); // the computer's clock may be corrected backwards while the test runs
        config(['matching.reranker' => 'off']);
        $student = StudentEnrollment::factory()->create();
        StudentCompetency::factory()->create(['student_id' => $student->student_id]);
        $opportunity = Opportunity::factory()->create(['academic_term_id' => $student->programTerm->academic_term_id, 'status' => 'published']);
        $opportunity->programs()->attach($student->programTerm->program_id, ['capacity' => 2]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $opportunity->host_establishment_id, 'program_id' => $student->programTerm->program_id, 'academic_term_id' => $student->programTerm->academic_term_id, 'capacity' => 2]);
        $moa = Moa::factory()->create(['host_establishment_id' => $opportunity->host_establishment_id, 'status' => 'active', 'effective_on' => today()->subDay(), 'expires_on' => today()->addYear()]);
        $moa->programs()->attach($student->programTerm->program_id);
        foreach ([$student->student, $opportunity] as $owner) {
            DB::table('embeddings')->insert(app(SemanticEmbeddings::class)->key($owner) + ['vector' => json_encode(array_fill(0, 768, 0.1)), 'generated_at' => now()->subMinute()]);
        }
        Http::fake(['*/recommendations' => Http::response(['data' => [['id' => $opportunity->id, 'similarity_score' => 0.83]], 'model_name' => config('matching.model'), 'model_version' => config('matching.revision')])]);

        return [$student, $opportunity];
    }

    public function test_the_schedule_makes_missing_lists_and_leaves_current_ones_alone(): void
    {
        [$student, $opportunity] = $this->context();
        $noSkills = StudentEnrollment::factory()->create(['program_term_id' => $student->program_term_id]);

        $this->artisan('internmatch:refresh-recommendations')->expectsOutputToContain('1 made')->assertSuccessful();
        $this->assertSame([$opportunity->id], DB::table('recommendations')->where('student_enrollment_id', $student->id)->pluck('opportunity_id')->all());
        $this->assertSame(0, DB::table('recommendation_generations')->where('student_enrollment_id', $noSkills->id)->count()); // waits for skills
        $this->assertSame(1, DB::table('notifications')->where('notifiable_id', $student->student->user_id)->count());

        // Nothing changed: no new list, no new AI call, no new notification.
        $this->artisan('internmatch:refresh-recommendations')->expectsOutputToContain('0 made')->assertSuccessful();
        Http::assertSentCount(1);
        $this->assertSame(1, DB::table('recommendation_generations')->where('student_enrollment_id', $student->id)->count());
    }

    public function test_a_list_is_made_again_when_the_choices_change(): void
    {
        [$student, $opportunity] = $this->context();
        $this->artisan('internmatch:refresh-recommendations')->assertSuccessful();

        // The company's MOA ended: the student can no longer take it, so the list is redone (now empty).
        Moa::where('host_establishment_id', $opportunity->host_establishment_id)->update(['expires_on' => today()->subDay(), 'effective_on' => today()->subYear()]);
        $this->artisan('internmatch:refresh-recommendations')->expectsOutputToContain('1 made')->assertSuccessful();
        $latest = DB::table('recommendation_generations')->where('student_enrollment_id', $student->id)->orderByDesc('id')->value('generation_id');
        $this->assertSame(0, DB::table('recommendations')->where('generation_id', $latest)->count());
        $this->assertSame(2, DB::table('recommendation_generations')->where('student_enrollment_id', $student->id)->count());
    }

    public function test_skills_never_processed_are_queued_once_and_the_empty_list_names_the_unfinished_requirements(): void
    {
        [$student, $opportunity] = $this->context();
        DB::table('embeddings')->where('owner_id', $student->student_id)->where('owner_type', $student->student->getMorphClass())->delete(); // e.g. an imported student
        Queue::fake();
        $this->artisan('internmatch:refresh-recommendations')->expectsOutputToContain('1 waiting')->assertSuccessful();
        $this->artisan('internmatch:refresh-recommendations')->assertSuccessful();
        Queue::assertPushed(RefreshSemanticEmbedding::class, 1); // once, not every run
        Queue::assertPushed(RefreshSemanticEmbedding::class, fn ($job) => $job->kind === 'student' && $job->id === $student->student_id);

        // A company that takes only students with approved requirements: the reason says which ones are left.
        $opportunity->update(['requires_cleared_requirements' => true]);
        $type = DB::table('requirement_types')->insertGetId(['code' => 'medical-x', 'name' => 'Medical Certificate', 'is_active' => true, 'kind' => 'document', 'coordinator_provided' => false]);
        DB::table('program_term_requirements')->insert(['program_term_id' => $student->program_term_id, 'requirement_type_id' => $type, 'is_required' => true, 'required_before_deployment' => true]);
        $why = RecommendationFreshness::whyEmpty($student->fresh(), app(OpportunityEligibility::class));
        $this->assertStringContainsString('Still to finish: ', $why[0]);
        $this->assertStringContainsString('Medical Certificate', $why[0]);
    }
}
