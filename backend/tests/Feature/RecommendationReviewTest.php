<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Filament\Resources\Recommendations\Pages\ListRecommendations;
use App\Models\Competency;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Recommendation;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\RecommendationReview;
use Filament\Facades\Filament;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Livewire\Livewire;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\Concerns\AcknowledgesPrivacyNotice;
use Tests\TestCase;

class RecommendationReviewTest extends TestCase
{
    use AcknowledgesPrivacyNotice;
    use LazilyRefreshDatabase;

    private function recommendation(StudentEnrollment $enrollment): Recommendation
    {
        return Recommendation::create([
            'generation_id' => (string) Str::uuid(), 'student_enrollment_id' => $enrollment->id,
            'opportunity_id' => Opportunity::factory()->create()->id, 'similarity_score' => 0.8,
            'distance_km' => 3.2, 'capacity_at_time' => 2, 'moa_status_at_time' => 'active',
            'rank' => 1, 'ranking_method' => 'cosine_with_placement_criteria',
            'snapshot' => ['model_version' => 'synthetic-test-only'], 'generated_at' => now(),
        ]);
    }

    public function test_native_review_is_scoped_validated_append_only_and_audited(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $own = $this->recommendation($enrollment);
        $other = $this->recommendation(StudentEnrollment::factory()->create());
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $this->actingAs($actor);
        Filament::setCurrentPanel(Filament::getPanel('manage'));
        $component = Livewire::test(ListRecommendations::class)->assertCanSeeTableRecords([$own])->assertCanNotSeeTableRecords([$other]);
        $component->callTableAction('review', $own, ['judgment' => 'suitable', 'reason' => 'short', 'confirm' => true])->assertHasTableActionErrors(['reason']);
        Livewire::test(ListRecommendations::class)->callTableAction('review', $own, ['judgment' => 'suitable', 'reason' => 'Synthetic evidence supports these tasks.', 'confirm' => true])->assertHasNoTableActionErrors();
        RecommendationReview::record($actor, $own, ['judgment' => 'uncertain', 'reason' => 'Additional evidence is required for this synthetic case.', 'confirm' => true]);
        $this->assertDatabaseCount('placement_judgments', 2);
        $this->assertDatabaseHas('placement_judgments', ['recommendation_id' => $own->id, 'judgment' => 'suitable', 'approved_by' => $actor->id]);
        $this->assertDatabaseHas('placement_judgments', ['recommendation_id' => $own->id, 'judgment' => 'uncertain']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'recommendation.judgment_recorded', 'actor_id' => $actor->id]);
        $this->assertEquals(0.8, $own->fresh()->similarity_score);
        $this->assertDatabaseCount('placements', 0);
        $this->assertFalse(RecommendationReview::query($actor)->whereKey($other->id)->exists());
    }

    public function test_tabs_search_and_counts_cover_every_recommendation_not_one_page(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $recs = collect(range(1, 33))->map(fn () => $this->recommendation(StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id])));
        RecommendationReview::record($actor, $recs[0], ['judgment' => 'suitable', 'reason' => 'Synthetic evidence supports these tasks.', 'confirm' => true]);

        // 33 recommendations over two pages of 30: the counts still cover all of them.
        $this->actingAs($actor)->getJson('/api/v1/recommendation-reviews')->assertOk()
            ->assertJsonPath('counts', ['all' => 33, 'reviewed' => 1, 'unreviewed' => 32])->assertJsonPath('last_page', 2);
        $this->getJson('/api/v1/recommendation-reviews?status=reviewed')->assertJsonPath('total', 1)->assertJsonPath('data.0.id', $recs[0]->id);
        $this->getJson('/api/v1/recommendation-reviews?status=unreviewed')->assertJsonPath('total', 32);
        $name = $recs[5]->studentEnrollment->student->user->name;
        $this->getJson('/api/v1/recommendation-reviews?search='.urlencode($name))->assertJsonPath('counts.all', 1);
        $this->getJson('/api/v1/recommendation-reviews?status=everything')->assertUnprocessable();
    }

    public function test_company_view_keeps_every_student_of_a_company_together(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $students = collect(range(1, 5))->map(fn () => StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id]));
        $first = $students->map(fn ($e) => $this->recommendation($e));
        $first->each(fn ($r, $i) => DB::table('recommendations')->where('id', $r->id)->update(['opportunity_id' => $first[0]->opportunity_id, 'rank' => 5 - $i])); // the last student has it nearest the top
        $others = collect(range(1, 7))->map(fn () => $this->recommendation(StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id])));
        $hidden = $this->recommendation(StudentEnrollment::factory()->create()); // another program

        // 8 companies: 6 on the first page, 2 on the second; no student is missing, repeated or split from the company.
        $pages = collect([1, 2])->map(fn ($p) => $this->actingAs($actor)->getJson("/api/v1/recommendation-reviews?by_company=1&page=$p")->assertOk()
            ->assertJsonPath('last_page', 2)->assertJsonPath('counts.all', 12)->json('data'));
        $this->assertCount(6, collect($pages[0])->pluck('opportunity_id')->unique());
        $this->assertCount(2, collect($pages[1])->pluck('opportunity_id')->unique());
        $rows = $pages->flatten(1);
        $this->assertEqualsCanonicalizing([...$first->pluck('id'), ...$others->pluck('id')], $rows->pluck('id')->all());
        $this->assertNotContains($hidden->id, $rows->pluck('id'));
        $together = $rows->where('opportunity_id', $first[0]->opportunity_id);
        $this->assertSame($first->pluck('id')->reverse()->values()->all(), $together->pluck('id')->values()->all());
        $this->assertSame(4, $together->keys()->last() - $together->keys()->first());

        // The page asks for every company first, then for the students of the one that is open.
        $overview = $this->getJson('/api/v1/recommendation-reviews?overview=1&status=unreviewed')->assertOk()->assertJsonPath('counts.all', 12)->json('companies');
        $this->assertCount(8, $overview);
        $company = collect($overview)->firstWhere('opportunity_id', $first[0]->opportunity_id);
        $this->assertSame([5, 3], [$company['students'], $company['suggested']]); // ranks 1 to 5: three are top matches
        $this->assertNotContains($hidden->opportunity_id, collect($overview)->pluck('opportunity_id'));
        $one = $this->getJson("/api/v1/recommendation-reviews?by_company=1&opportunity_id={$company['opportunity_id']}&program_term_id={$company['program_term_id']}")->assertOk()->json('data');
        $this->assertSame($first->pluck('id')->reverse()->values()->all(), collect($one)->pluck('id')->all());
        $this->getJson("/api/v1/recommendation-reviews?by_company=1&opportunity_id={$hidden->opportunity_id}")->assertOk()->assertJsonCount(0, 'data');
        $this->getJson('/api/v1/recommendation-reviews?overview=1&status=reviewed')->assertOk()->assertJsonCount(0, 'companies');
    }

    public function test_answers_are_saved_one_student_at_a_time_and_say_if_they_match_the_suggestion(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create(['name' => 'Real Coordinator']);
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $with = function (array $listed) use ($enrollment) {
            $record = $this->recommendation(StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id]));
            DB::table('recommendations')->where('id', $record->id)->update(['snapshot' => json_encode(['competencies' => array_map(fn ($has) => ['name' => 'Skill', 'listed' => $has], $listed)])]);

            return $record;
        };
        $half = $with([true, true, false, false]);
        $few = $with([true, false, false]);
        $none = $with([]);
        DB::table('recommendations')->where('id', $none->id)->update(['rank' => 3]);
        $final = $with([false, false]);
        Placement::factory()->create(['student_enrollment_id' => $final->student_enrollment_id, 'opportunity_id' => $final->opportunity_id, 'host_establishment_id' => $final->opportunity->host_establishment_id, 'status' => 'approved']);

        $rows = collect($this->actingAs($actor)->getJson('/api/v1/recommendation-reviews?by_company=1')->assertOk()->json('data'))->keyBy('id');
        $this->assertSame('suitable', $rows[$half->id]['suggestion']['judgment']);
        $this->assertSame('unsuitable', $rows[$few->id]['suggestion']['judgment']);
        $this->assertSame('suitable', $rows[$none->id]['suggestion']['judgment']); // no skills: the student's own ranking
        $this->assertStringContainsString('3 best matches', $rows[$none->id]['suggestion']['reason']);
        $this->assertSame('suitable', $rows[$final->id]['suggestion']['judgment']); // the final list comes first
        $this->assertDatabaseCount('placement_judgments', 0); // a suggestion is never a judgment

        $answer = fn ($record) => ['answers' => [['id' => $record->id, 'judgment' => 'suitable']], 'confirm' => true];
        $this->postJson('/api/v1/recommendation-reviews/confirm', ['answers' => $answer($half)['answers']])->assertUnprocessable();
        // Many at once is refused: a judgment is made for one student.
        $this->postJson('/api/v1/recommendation-reviews/confirm', ['answers' => [$answer($half)['answers'][0], $answer($few)['answers'][0]], 'confirm' => true])->assertUnprocessable();
        $this->postJson('/api/v1/recommendation-reviews/confirm', $answer($half))->assertCreated()->assertJsonPath('data.saved', 1);
        $this->postJson('/api/v1/recommendation-reviews/confirm', $answer($few))->assertCreated()->assertJsonPath('data.saved', 1);
        $this->assertStringContainsString('Same as the suggestion', DB::table('placement_judgments')->where('recommendation_id', $half->id)->value('reason'));
        $this->assertStringContainsString('Different from the suggestion', DB::table('placement_judgments')->where('recommendation_id', $few->id)->value('reason'));
        $this->assertDatabaseHas('placement_judgments', ['recommendation_id' => $half->id, 'coordinator_id' => $actor->id, 'approved_by' => $actor->id]);
        $this->getJson('/api/v1/recommendation-reviews?status=reviewed')->assertJsonPath('total', 2)->assertJsonPath('data.0.history.0.by', 'Real Coordinator');

        // Sent twice: nothing is saved again. Another program's student: nothing is saved at all.
        $this->postJson('/api/v1/recommendation-reviews/confirm', $answer($half))->assertJsonPath('data.saved', 0);
        $other = $this->recommendation(StudentEnrollment::factory()->create());
        $this->postJson('/api/v1/recommendation-reviews/confirm', $answer($other))->assertNotFound();
        $this->assertDatabaseCount('placement_judgments', 2);
        $this->actingAs(User::factory()->withRole(Role::Dean)->create())->postJson('/api/v1/recommendation-reviews/confirm', $answer($half))->assertForbidden();
    }

    public function test_a_short_page_of_students_set_to_their_suggestions_is_saved_with_how_each_was_answered(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $ids = [];
        foreach (range(1, 6) as $n) {
            $record = $this->recommendation(StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id]));
            DB::table('recommendations')->where('id', $record->id)->update(['snapshot' => json_encode(['competencies' => [['name' => 'Skill', 'listed' => true]]])]);
            $ids[] = $record->id;
        }
        $answers = array_map(fn ($id) => ['id' => $id, 'judgment' => $id === $ids[1] ? 'unsuitable' : 'suitable'], $ids);
        $save = fn (array $answers, array $more = []) => $this->actingAs($actor)->postJson('/api/v1/recommendation-reviews/confirm', ['answers' => $answers, 'confirm' => true] + $more);
        $save($answers, ['suggestion_shown' => true])->assertUnprocessable(); // more than one short page
        $save(array_slice($answers, 0, 5))->assertUnprocessable();
        $save(array_slice($answers, 0, 5), ['suggestion_shown' => true])->assertCreated()->assertJsonPath('data.saved', 5);
        $reason = fn (int $id) => DB::table('placement_judgments')->where('recommendation_id', $id)->value('reason');
        $this->assertStringStartsWith('The suggestion was shown and the coordinator kept it.', $reason($ids[0]));
        $this->assertStringStartsWith('The suggestion was shown and the coordinator changed it.', $reason($ids[1]));
        Http::fake(['*' => Http::response([], 500)]);
        $this->getJson('/api/v1/matching-model')->assertJsonPath('judgments.suitable', 4)->assertJsonPath('judgments.not_suitable', 1)->assertJsonPath('judgments.kept', 4);
    }

    public function test_rotation_program_suggestions_go_by_skills_and_old_lists_use_the_skills_recorded_now(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $record = $this->recommendation($enrollment); // placed there by the rotation; the saved list has no skills
        DB::table('recommendations')->where('id', $record->id)->update(['snapshot' => json_encode(['competencies' => []])]);
        Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'opportunity_id' => $record->opportunity_id, 'host_establishment_id' => $record->opportunity->host_establishment_id, 'status' => 'approved']);
        $suggestion = fn () => $this->actingAs($actor)->getJson('/api/v1/recommendation-reviews')->assertOk()->json('data.0');
        $this->assertSame('suitable', $suggestion()['suggestion']['judgment']);

        config(['internmatch.rotation.programs' => [$enrollment->programTerm->program->code]]);
        DB::table('recommendations')->where('id', $record->id)->update(['rank' => 4]);
        $this->assertSame('unsuitable', $suggestion()['suggestion']['judgment']); // placed there, but the rotation says nothing about fit
        [$has, $a, $b] = Competency::factory()->count(3)->create()->all();
        $record->opportunity->competencies()->attach([$has->id, $a->id, $b->id]);
        $enrollment->student->studentCompetencies()->create(['competency_id' => $has->id, 'level' => 50]);
        $row = $suggestion();
        $this->assertSame([true, false, false], array_column($row['skills'], 'has'));
        $this->assertSame('unsuitable', $row['suggestion']['judgment']);
    }

    public function test_administrator_has_no_academic_judgment_authority(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        $recommendation = $this->recommendation(StudentEnrollment::factory()->create());
        $this->actingAs($admin)->get('/manage/recommendations')->assertForbidden();
        $this->assertFalse(RecommendationReview::query($admin)->exists());
        try {
            RecommendationReview::record($admin, $recommendation, ['judgment' => 'suitable', 'reason' => 'Cannot authorize academic judgment.', 'confirm' => true]);
            $this->fail('Admin judgment must be denied');
        } catch (HttpException $error) {
            $this->assertSame(403, $error->getStatusCode());
        }
        $this->assertSame(0, DB::table('placement_judgments')->count());
    }

    public function test_review_list_survives_an_archived_student_account(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $this->recommendation($enrollment);
        $enrollment->student->user->delete(); // retired account (soft delete)
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);

        $this->actingAs($actor)->getJson('/api/v1/recommendation-reviews')->assertOk()
            ->assertJsonPath('data.0.student_name', 'Archived student account');
    }

    public function test_react_review_api_preserves_frozen_facts_history_and_program_scope(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $own = $this->recommendation($enrollment);
        $other = $this->recommendation(StudentEnrollment::factory()->create());
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($enrollment->programTerm->program_id);
        $before = $own->fresh()->getAttributes();
        $url = '/api/v1/recommendation-reviews/';
        $this->actingAs($actor)->getJson($url)->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $own->id);
        $this->postJson($url.$other->id, [])->assertNotFound();
        $this->postJson($url.$own->id, ['judgment' => 'suitable', 'reason' => 'Synthetic test judgment'])->assertUnprocessable();
        foreach (['suitable', 'uncertain'] as $judgment) {
            $this->postJson($url.$own->id, ['judgment' => $judgment, 'reason' => 'Synthetic test judgment, not approved training data.', 'confirm' => true])->assertCreated();
        }
        $this->getJson($url)->assertOk()->assertJsonCount(2, 'data.0.history')->assertJsonPath('data.0.history.0.judgment', 'uncertain');
        $this->assertSame($before, $own->fresh()->getAttributes());
        $this->assertDatabaseCount('placements', 0);
        foreach ([Role::Student, Role::Supervisor, Role::Dean, Role::Admin] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create())->getJson($url)->assertForbidden();
            $this->postJson($url.$own->id, [])->assertForbidden();
        }
    }
}
