<?php

namespace Tests\Feature;

use App\Models\Competency;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Recommendation;
use App\Models\StudentCompetency;
use App\Models\StudentEnrollment;
use App\Services\GenerateRecommendations;
use App\Services\SemanticEmbeddings;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Logistic Regression reranking is used only when the AI service reports a validated model; otherwise,
 * and whenever the reranker endpoint fails, recommendations keep cosine order.
 */
class SupervisedRerankingTest extends TestCase
{
    use LazilyRefreshDatabase;

    /** A student and two eligible opportunities with cached vectors. */
    private function context(): array
    {
        $student = StudentEnrollment::factory()->create();
        StudentCompetency::factory()->create(['student_id' => $student->student_id]);
        $opportunities = [];
        foreach ([1, 2] as $i) {
            $opportunity = Opportunity::factory()->create(['academic_term_id' => $student->programTerm->academic_term_id, 'status' => 'published']);
            $opportunity->programs()->attach($student->programTerm->program_id, ['capacity' => 2]);
            DB::table('host_program_capacity')->insert(['host_establishment_id' => $opportunity->host_establishment_id, 'program_id' => $student->programTerm->program_id, 'academic_term_id' => $student->programTerm->academic_term_id, 'capacity' => 2]);
            $moa = Moa::factory()->create(['host_establishment_id' => $opportunity->host_establishment_id, 'status' => 'active', 'effective_on' => today()->subDay(), 'expires_on' => today()->addYear()]);
            $moa->programs()->attach($student->programTerm->program_id);
            $this->cache($opportunity);
            $opportunities[] = $opportunity;
        }
        $this->cache($student->student);

        return [$student, ...$opportunities];
    }

    private function cache($owner): void
    {
        DB::table('embeddings')->insert(app(SemanticEmbeddings::class)->key($owner) + ['vector' => json_encode(array_fill(0, 768, 0.1)), 'generated_at' => now()]);
    }

    private function identity(): array
    {
        return ['model_name' => config('matching.model'), 'model_version' => config('matching.revision')];
    }

    private function generate(StudentEnrollment $student)
    {
        return $this->actingAs($student->student->user)->postJson('/api/v1/enrollments/'.$student->id.'/recommendations')->assertOk();
    }

    public function test_validated_model_orders_by_suitability_probability_and_records_it(): void
    {
        [$student, $first, $second] = $this->context();
        Http::fake(['*/recommendations/ml' => Http::response($this->identity() + [
            'ranking_method' => 'logistic_regression',
            'ranker' => ['trained_at' => '2026-11-20T00:00:00+00:00', 'model_sha256' => 'abc'],
            'data' => [
                ['id' => $second->id, 'similarity_score' => 0.61, 'ml_score' => 0.91],
                ['id' => $first->id, 'similarity_score' => 0.88, 'ml_score' => 0.42],
            ],
        ])]);

        $this->generate($student)
            ->assertJsonPath('data.0.opportunity_id', $second->id)->assertJsonPath('data.0.rank', 1)
            ->assertJsonPath('data.0.ranking_method', 'logistic_regression')
            ->assertJsonPath('data.0.snapshot.suitability_probability', 0.91)
            ->assertJsonPath('data.0.snapshot.criteria', 'Ordered by skills match, distance, and past coordinator judgments.')
            ->assertJsonPath('data.1.opportunity_id', $first->id);

        // Spec §9: features are similarity, distance, skill overlap and program; agreement and capacity are not sent.
        Http::assertSent(fn (ClientRequest $request) => str_ends_with($request->url(), '/recommendations/ml')
            && $request['program'] === $student->programTerm->program->code
            && array_keys($request['candidates'][0]) === ['id', 'vector', 'distance_km', 'keyword_overlap']);
        Http::assertSentCount(1);
    }

    public function test_a_model_built_from_test_labels_ranks_test_students_only(): void
    {
        [$student, $first, $second] = $this->context();
        Http::fake(['*/recommendations/ml' => Http::response($this->identity() + [
            'ranking_method' => 'logistic_regression',
            'ranker' => ['trained_at' => '2026-12-11T00:00:00+00:00', 'model_sha256' => 'abc', 'synthetic' => true],
            'data' => [
                ['id' => $second->id, 'similarity_score' => 0.61, 'ml_score' => 0.91],
                ['id' => $first->id, 'similarity_score' => 0.88, 'ml_score' => 0.42],
            ],
        ])]);

        // Real student: similarity order, even if the service answered with the test model.
        $this->generate($student)
            ->assertJsonPath('data.0.opportunity_id', $first->id)
            ->assertJsonPath('data.0.ranking_method', 'cosine_then_distance')
            ->assertJsonMissingPath('data.0.snapshot.suitability_probability');
        Http::assertSent(fn (ClientRequest $request) => $request['allow_test_model'] === false);
        Http::assertNotSent(fn (ClientRequest $request) => $request['allow_test_model'] === true);

        // Test student: the test model may rank, so demonstrations keep working.
        // Test students only see test companies, so the whole context becomes test data.
        foreach (['student_enrollments', 'students', 'users', 'opportunities', 'host_establishments', 'moas', 'academic_terms', 'program_terms'] as $table) {
            DB::table($table)->update(['is_synthetic' => true]);
        }
        app(GenerateRecommendations::class)->generate($student->student->user, StudentEnrollment::withoutGlobalScopes()->findOrFail($student->id));
        $top = Recommendation::where('student_enrollment_id', $student->id)->latest('id')->take(2)->get()->firstWhere('rank', 1);
        $this->assertSame('logistic_regression', $top->ranking_method);
        $this->assertSame($second->id, $top->opportunity_id);
        Http::assertSent(fn (ClientRequest $request) => $request['allow_test_model'] === true);
    }

    public function test_service_fallback_keeps_cosine_order(): void
    {
        [$student, $first, $second] = $this->context();
        Http::fake(['*/recommendations/ml' => Http::response($this->identity() + [
            'ranking_method' => 'cosine_fallback',
            'data' => [['id' => $first->id, 'similarity_score' => 0.88], ['id' => $second->id, 'similarity_score' => 0.61]],
        ])]);

        $this->generate($student)
            ->assertJsonPath('data.0.opportunity_id', $first->id)
            ->assertJsonPath('data.0.ranking_method', 'cosine_then_distance')
            ->assertJsonMissingPath('data.0.snapshot.suitability_probability');
    }

    public function test_unreachable_reranker_falls_back_to_plain_cosine(): void
    {
        [$student, $first, $second] = $this->context();
        Http::fake([
            '*/recommendations/ml' => Http::response(['detail' => 'Not Found'], 404),
            '*/recommendations' => Http::response($this->identity() + ['data' => [
                ['id' => $second->id, 'similarity_score' => 0.7], ['id' => $first->id, 'similarity_score' => 0.5],
            ]]),
        ]);

        $this->generate($student)->assertJsonPath('data.0.opportunity_id', $second->id)->assertJsonPath('data.0.ranking_method', 'cosine_then_distance');
        Http::assertSentCount(2);
    }

    public function test_reranker_off_never_calls_the_model(): void
    {
        [$student, $first, $second] = $this->context();
        config(['matching.reranker' => 'off']);
        Http::fake([
            '*/recommendations/ml' => Http::response([], 500),
            '*/recommendations' => Http::response($this->identity() + ['data' => [
                ['id' => $first->id, 'similarity_score' => 0.7], ['id' => $second->id, 'similarity_score' => 0.5],
            ]]),
        ]);
        $this->generate($student);
        Http::assertNotSent(fn (ClientRequest $request) => str_ends_with($request->url(), '/recommendations/ml'));
    }

    public function test_out_of_range_probabilities_are_rejected(): void
    {
        [$student, $first, $second] = $this->context();
        Http::fake(['*/recommendations/ml' => Http::response($this->identity() + ['ranking_method' => 'logistic_regression', 'data' => [
            ['id' => $first->id, 'similarity_score' => 0.7, 'ml_score' => 1.7], ['id' => $second->id, 'similarity_score' => 0.5, 'ml_score' => 0.2],
        ]])]);
        $this->actingAs($student->student->user)->postJson('/api/v1/enrollments/'.$student->id.'/recommendations')->assertStatus(503);
    }

    public function test_skill_overlap_is_sent_and_a_skill_kept_twice_is_not_shown_as_missing(): void
    {
        [$student, $first, $second] = $this->context();
        $copy = fn (string $name, bool $synthetic) => Competency::factory()->create(['name' => $name, 'is_synthetic' => $synthetic]);
        StudentCompetency::factory()->create(['student_id' => $student->student_id, 'competency_id' => $copy('Numerical skills', true)->id, 'level' => 80]);
        $first->competencies()->attach($copy('Numerical Skills', false)->id, ['minimum_level' => 0, 'is_required' => true]);
        $first->competencies()->attach($copy('Tax Research', false)->id, ['minimum_level' => 0, 'is_required' => true]);
        foreach ([$student->student->fresh(), $first->fresh()] as $owner) {
            $this->cache($owner);
        }
        Http::fake(['*/recommendations/ml' => Http::response($this->identity() + ['ranking_method' => 'cosine_fallback',
            'data' => [['id' => $first->id, 'similarity_score' => 0.9], ['id' => $second->id, 'similarity_score' => 0.8]]])]);

        $this->generate($student);

        Http::assertSent(fn (ClientRequest $request) => collect($request['candidates'])->pluck('keyword_overlap', 'id')->all() === [$first->id => 0.5, $second->id => null]);
        $skills = collect(Recommendation::where('opportunity_id', $first->id)->firstOrFail()->snapshot['competencies'])->pluck('level', 'name')->all();
        $this->assertSame(80, $skills['Numerical Skills']);
        $this->assertNull($skills['Tax Research']);
    }
}
