<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Competency;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\StudentCompetency;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\SemanticEmbeddings;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SemanticMatchingTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function context(): array
    {
        $student = StudentEnrollment::factory()->create();
        StudentCompetency::factory()->create(['student_id' => $student->student_id]);
        $opportunity = Opportunity::factory()->create(['academic_term_id' => $student->programTerm->academic_term_id, 'status' => 'published']);
        $opportunity->programs()->attach($student->programTerm->program_id, ['capacity' => 2]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $opportunity->host_establishment_id, 'program_id' => $student->programTerm->program_id, 'academic_term_id' => $student->programTerm->academic_term_id, 'capacity' => 2]);
        $moa = Moa::factory()->create(['host_establishment_id' => $opportunity->host_establishment_id, 'status' => 'active', 'effective_on' => today()->subDay(), 'expires_on' => today()->addYear()]);
        $moa->programs()->attach($student->programTerm->program_id);

        return [$student, $opportunity];
    }

    private function cache($owner): void
    {
        DB::table('embeddings')->insert(app(SemanticEmbeddings::class)->key($owner) + ['vector' => json_encode(array_fill(0, 768, 0.1)), 'generated_at' => now()]);
    }

    public function test_generation_filters_first_freezes_facts_notifies_and_records_empty_generations(): void
    {
        config(['matching.reranker' => 'off']); // plain cosine path; reranking is covered by SupervisedRerankingTest
        [$student, $opportunity] = $this->context();
        $skill = $student->student->studentCompetencies()->firstOrFail();
        $skill->update(['level' => 82]);
        $opportunity->competencies()->attach($skill->competency_id, ['minimum_level' => 50, 'is_required' => true]);
        $this->cache($student->student);
        $this->cache($opportunity);
        Http::fake(['*/recommendations' => Http::response(['data' => [['id' => $opportunity->id, 'similarity_score' => 0.83]], 'model_name' => config('matching.model'), 'model_version' => config('matching.revision')])]);
        $url = '/api/v1/enrollments/'.$student->id.'/recommendations';
        $this->actingAs($student->student->user)->postJson($url)->assertOk()->assertJsonPath('data.0.similarity_score', 0.83)->assertJsonPath('data.0.capacity_at_time', 2)
            ->assertJsonPath('data.0.snapshot.competencies.0.level', 82);
        $this->assertDatabaseCount('notifications', 1);
        $this->assertDatabaseCount('recommendations', 1);
        $opportunity->update(['status' => 'closed']);
        $skill->update(['level' => 20]);
        $this->getJson($url)->assertOk()->assertJsonPath('data.0.capacity_at_time', 2)
            ->assertJsonPath('data.0.snapshot.competencies.0.level', 82);
        $skill->update(['level' => 82]);
        $this->postJson($url)->assertOk()->assertJsonCount(0, 'data');
        $this->getJson($url)->assertOk()->assertJsonCount(0, 'data');
        $this->assertDatabaseCount('recommendation_generations', 2);
        Http::assertSentCount(1);
    }

    public function test_coordinator_generates_for_many_students_in_one_request(): void
    {
        config(['matching.reranker' => 'off']);
        [$student, $opportunity] = $this->context();
        $this->cache($student->student);
        $this->cache($opportunity);
        $notReady = StudentEnrollment::factory()->create(['program_term_id' => $student->program_term_id]); // no embeddings yet
        $otherProgram = StudentEnrollment::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($student->programTerm->program_id);
        Http::fake(['*/recommendations' => Http::response(['data' => [['id' => $opportunity->id, 'similarity_score' => 0.83]], 'model_name' => config('matching.model'), 'model_version' => config('matching.revision')])]);

        $this->actingAs($student->student->user)->postJson('/api/v1/recommendations/batch', ['enrollment_ids' => [$student->id]])->assertForbidden();
        $rows = $this->actingAs($coordinator)->postJson('/api/v1/recommendations/batch', ['enrollment_ids' => [$student->id, $notReady->id, $otherProgram->id]])
            ->assertOk()->json('data');
        $this->assertSame(['Updated', 'Failed', 'Failed'], array_column($rows, 'status'));
        $this->assertSame(0.83, $rows[0]['current']['similarity']);
        $this->assertStringContainsString('Competency embeddings are not ready', $rows[1]['reason']);
        $this->assertSame('This student is not in your programs.', $rows[2]['reason']);
        // Running again with the same result reports "Unchanged"; one request did all students.
        $this->assertSame('Unchanged', $this->postJson('/api/v1/recommendations/batch', ['enrollment_ids' => [$student->id]])->json('data.0.status'));
        $this->postJson('/api/v1/recommendations/batch', ['enrollment_ids' => range(1, 26)])->assertUnprocessable();
    }

    public function test_an_imported_skill_without_a_level_counts_as_a_skill_the_student_has(): void
    {
        config(['matching.reranker' => 'off']);
        [$student, $opportunity] = $this->context();
        $student->student->studentCompetencies()->update(['level' => null]);
        $has = $student->student->studentCompetencies()->first()->competency;
        $missing = Competency::factory()->create();
        $opportunity->competencies()->sync([$has->id => ['minimum_level' => 0, 'is_required' => true], $missing->id => ['minimum_level' => 0, 'is_required' => true]]);
        $this->cache($student->student->fresh());
        $this->cache($opportunity->fresh());
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($student->programTerm->program_id);
        Http::fake(['*/recommendations' => Http::response(['data' => [['id' => $opportunity->id, 'similarity_score' => 0.83]], 'model_name' => config('matching.model'), 'model_version' => config('matching.revision')])]);

        $this->actingAs($coordinator)->postJson('/api/v1/enrollments/'.$student->id.'/recommendations')->assertOk();
        $skills = collect($this->getJson('/api/v1/recommendation-reviews')->assertOk()->json('data.0.skills'))->pluck('has', 'name');
        $this->assertTrue($skills[$has->name]);
        $this->assertFalse($skills[$missing->name]);
    }

    public function test_missing_or_stale_vectors_and_cross_student_generation_are_rejected(): void
    {
        [$student, $opportunity] = $this->context();
        Http::preventStrayRequests();
        $url = '/api/v1/enrollments/'.$student->id.'/recommendations';
        $this->actingAs($student->student->user)->postJson($url)->assertConflict();
        $this->cache($student->student);
        $this->cache($opportunity);
        $opportunity->update(['tasks' => 'Changed task text']);
        $this->postJson($url)->assertConflict();
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->postJson($url)->assertNotFound();
        $this->actingAs(User::factory()->withRole(Role::Admin)->create())->postJson($url)->assertForbidden();
        $this->assertDatabaseCount('recommendations', 0);
    }

    public function test_embedding_cache_verifies_prefix_model_hash_and_reuses_valid_provenance(): void
    {
        [$student] = $this->context();
        $service = app(SemanticEmbeddings::class);
        $key = $service->key($student->student);
        Http::fake(['*/embeddings' => Http::response($key + ['vector' => array_fill(0, 768, 0.1)])]);
        $service->refresh($student->student);
        $service->refresh($student->student);
        Http::assertSentCount(1);
        Http::assertSent(fn ($request) => $request['kind'] === 'student');
        $this->assertNotNull($service->cached($student->student));
        $this->assertDatabaseCount('embeddings', 1);
    }

    public function test_skills_in_the_qualifications_are_matched_but_eligibility_and_documents_are_not(): void
    {
        $embeddings = app(SemanticEmbeddings::class);
        $opportunity = Opportunity::factory()->create(['qualifications' => null]);
        $without = $embeddings->source($opportunity);
        $key = $embeddings->key($opportunity);

        // Who may apply and what to bring: the text sent to the model, and so the stored vector, stay the same.
        $opportunity->update(['qualifications' => '4th-year BS Criminology student; eligible for internship; due-diligence requirements complete; male trainees only. Other requirements: Endorsement letter; medical certificate; prescribed OJT uniform and ID.']);
        $this->assertSame($key, $embeddings->key($opportunity));

        $opportunity->update(['qualifications' => "BSIT student; basic programming knowledge; networking fundamentals; eligible for internship.\nOther requirements: Resume; ASP.NET and Node.js; female applicants with good driving skills"]);
        $this->assertSame($without."\nbasic programming knowledge; networking fundamentals; ASP.NET and Node.js", $embeddings->source($opportunity));
        $this->assertNotSame($key['source_text_hash'], $embeddings->key($opportunity)['source_text_hash']);
    }

    public function test_the_model_receives_the_skills_in_the_qualifications(): void
    {
        $opportunity = Opportunity::factory()->create(['qualifications' => 'Resume; able to read a chart of accounts']);
        $key = app(SemanticEmbeddings::class)->key($opportunity);
        Http::fake(['*/embeddings' => Http::response(['vector' => array_fill(0, 768, 0.1), 'source_text_hash' => $key['source_text_hash'], 'model_name' => $key['model_name'], 'model_version' => $key['model_version']])]);
        app(SemanticEmbeddings::class)->refresh($opportunity);
        Http::assertSent(fn ($request) => str_contains($request['text'], 'able to read a chart of accounts') && ! str_contains($request['text'], 'Resume'));
        $this->assertNotNull(app(SemanticEmbeddings::class)->cached($opportunity));
    }

    public function test_interest_is_owned_persistent_and_cannot_bypass_eligibility_or_closed_enrollment(): void
    {
        [$student, $opportunity] = $this->context();
        $url = '/api/v1/enrollments/'.$student->id.'/opportunities/'.$opportunity->id.'/interest';
        $this->actingAs($student->student->user)->postJson($url, ['interested' => false])->assertNotFound();
        $this->postJson($url, ['interested' => true])->assertNoContent();
        $this->getJson('/api/v1/enrollments/'.$student->id.'/interests')->assertJsonPath('data.0', $opportunity->id);
        $this->postJson($url, ['interested' => false])->assertNoContent();
        $this->getJson('/api/v1/enrollments/'.$student->id.'/interests')->assertJsonCount(0, 'data');
        $opportunity->update(['status' => 'closed']);
        $this->postJson($url, ['interested' => true])->assertUnprocessable();
        $student->update(['status' => 'withdrawn']);
        $this->postJson($url, ['interested' => false])->assertConflict();
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->postJson($url, ['interested' => true])->assertNotFound();
        $this->actingAs(User::factory()->withRole(Role::Admin)->create())->postJson($url, ['interested' => true])->assertForbidden();
    }

    public function test_an_unreachable_ai_service_gives_a_plain_message_and_saves_nothing(): void
    {
        [$enrollment, $opportunity] = $this->context();
        $this->cache($enrollment->student);
        $this->cache($opportunity);
        Http::fake(['*' => Http::failedConnection()]);
        $this->actingAs($enrollment->student->user)->postJson("/api/v1/enrollments/{$enrollment->id}/recommendations")->assertStatus(503)
            ->assertJsonPath('message', 'The recommendation service is not available right now. The saved recommendations were not changed. Try again in a few minutes.');
        $this->assertDatabaseCount('recommendations', 0);
        $this->assertDatabaseCount('recommendation_generations', 0);
    }
}
