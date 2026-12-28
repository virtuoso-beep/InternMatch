<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Competency;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentCompetency;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\Haversine;
use App\Services\RecommendationLearning;
use App\Services\SemanticEmbeddings;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\Concerns\MakesSyntheticLabels;
use Tests\TestCase;

/** Recommendation learning (spec §9): live counts, the 30/30 rule, run history, roles and test data. */
class RecommendationLearningTest extends TestCase
{
    use LazilyRefreshDatabase, MakesSyntheticLabels;

    /** These tests are about learning from judgments; learning from the final list has its own test. */
    protected function setUp(): void
    {
        parent::setUp();
        config(['matching.label_source' => 'judgments']);
    }

    private function admin(): User
    {
        return User::factory()->withRole(Role::Admin)->create();
    }

    /** One recommendation plus one approved judgment for a student of the given enrollment. */
    private function judge(StudentEnrollment $enrollment, string $judgment, bool $approved = true, float $similarity = 0.8, ?User $by = null): int
    {
        $by ??= User::factory()->withRole(Role::Coordinator)->create();
        $rec = DB::table('recommendations')->insertGetId(['generation_id' => (string) Str::uuid(), 'student_enrollment_id' => $enrollment->id,
            'opportunity_id' => Opportunity::factory()->create()->id, 'similarity_score' => $similarity, 'distance_km' => 4, 'capacity_at_time' => 2,
            'moa_status_at_time' => 'active', 'rank' => 1, 'ranking_method' => 'cosine_then_distance',
            'snapshot' => json_encode(['competencies' => [['name' => 'A', 'level' => 80], ['name' => 'B', 'level' => null]]]), 'generated_at' => now()]);
        $this->judgeRecommendation($rec, $judgment, $approved, $by);

        return $rec;
    }

    private function judgeRecommendation(int $rec, string $judgment, bool $approved = true, ?User $by = null): void
    {
        $by ??= User::factory()->withRole(Role::Coordinator)->create();
        DB::table('placement_judgments')->insert(['recommendation_id' => $rec, 'coordinator_id' => $by->id, 'judgment' => $judgment, 'reason' => 'test',
            'approved_by' => $approved ? $by->id : null, 'approved_at' => $approved ? now() : null, 'created_at' => now(), 'updated_at' => now()]);
    }

    /** $students real students, each with 5 judged pairs; $suitablePerStudent of each student's pairs are suitable. */
    private function cohort(int $students, int $suitablePerStudent = 2): StudentEnrollment
    {
        $first = StudentEnrollment::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        for ($s = 0; $s < $students; $s++) {
            $enrollment = $s === 0 ? $first : StudentEnrollment::factory()->create(['program_term_id' => $first->program_term_id]);
            for ($pair = 0; $pair < 5; $pair++) {
                $this->judge($enrollment, $pair < $suitablePerStudent ? 'suitable' : 'unsuitable', true, $pair < $suitablePerStudent ? 0.85 : 0.4, $coordinator);
            }
        }

        return $first;
    }

    public function test_counts_are_live_latest_approved_per_pair_excluding_test_students_and_uncertain(): void
    {
        $real = StudentEnrollment::factory()->create();
        $test = StudentEnrollment::factory()->create(['program_term_id' => $real->program_term_id, 'is_synthetic' => true]);
        $changed = $this->judge($real, 'suitable');
        $this->judgeRecommendation($changed, 'unsuitable');   // the latest judgment of a pair counts
        $this->judge($real, 'uncertain');                      // counted, but never trained on
        $this->judge($test, 'suitable');                       // test student: never counted
        $this->judge($real, 'suitable', approved: false);      // not approved: never counted

        $learning = app(RecommendationLearning::class);
        $this->assertSame(['suitable' => 0, 'not_suitable' => 1, 'uncertain' => 1], $learning->counts()['overall']);
        $this->judge($real, 'suitable');
        $this->assertSame(1, $learning->counts()['overall']['suitable']); // live, not cached
        $this->assertCount(2, $learning->realRows());
    }

    public function test_admin_sees_everything_and_coordinators_see_only_their_programs_read_only(): void
    {
        Http::fake(['*/recommendations/ml/status' => Http::response(['active' => false, 'reason' => 'No trained model is installed.', 'card' => null])]);
        $own = StudentEnrollment::factory()->create();
        $other = StudentEnrollment::factory()->create();
        $this->judge($own, 'suitable');
        $this->judge($other, 'unsuitable');
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($own->programTerm->program_id);
        $empty = Program::factory()->create();
        $coordinator->programs()->attach($empty->id);

        $this->actingAs($this->admin())->getJson('/api/v1/recommendation-learning')->assertOk()
            ->assertJsonPath('role', 'admin')->assertJsonPath('ranking.mode', 'similarity')
            ->assertJsonPath('counts.overall.suitable', 1)->assertJsonPath('counts.overall.not_suitable', 1)->assertJsonPath('counts.required', 30)
            ->assertJsonPath('technical.fallback', null)->assertJsonPath('history', []);

        $response = $this->actingAs($coordinator)->getJson('/api/v1/recommendation-learning')->assertOk()->assertJsonPath('role', 'coordinator');
        $this->assertEquals(collect([$empty->code => ['suitable' => 0, 'not_suitable' => 0, 'uncertain' => 0],
            $own->programTerm->program->code => ['suitable' => 1, 'not_suitable' => 0, 'uncertain' => 0]])->sortKeys()->all(),
            $response->json('counts.by_program')); // every assigned program, with zeros when it has no judgments
        $this->assertArrayNotHasKey($other->programTerm->program->code, $response->json('counts.by_program'));
        $response->assertJsonMissingPath('history')->assertJsonMissingPath('technical');
        $this->postJson('/api/v1/recommendation-learning/update')->assertForbidden();

        foreach ([Role::Dean, Role::Student, Role::Supervisor] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create())->getJson('/api/v1/recommendation-learning')->assertForbidden();
        }
    }

    public function test_too_few_judgments_are_recorded_without_training(): void
    {
        Http::fake();
        $this->cohort(students: 3);
        $admin = $this->admin();
        $this->actingAs($admin)->postJson('/api/v1/recommendation-learning/update')->assertOk()
            ->assertJsonPath('data.result', 'not_enough_data')->assertJsonPath('data.suitable', 6)->assertJsonPath('data.not_suitable', 9);
        Http::assertNotSent(fn (ClientRequest $request) => str_ends_with($request->url(), '/ml/train'));
        $this->assertDatabaseHas('ranker_runs', ['result' => 'not_enough_data', 'source' => 'admin', 'user_id' => $admin->id, 'used_test_data' => false]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'recommendations.learning_run']);
    }

    public function test_enough_judgments_are_trained_and_every_outcome_is_recorded(): void
    {
        $this->cohort(students: 15); // 30 suitable, 45 not suitable
        $report = fn (string $result) => ['result' => $result, 'reason' => $result === 'updated' ? null : 'Leave-one-student-out F1 0.600 is not better than similarity alone (0.640).',
            'counts' => ['suitable' => 30, 'not_suitable' => 45], 'fallback' => null,
            'metrics' => ['model' => ['overall' => ['accuracy' => 0.8, 'precision' => 0.7, 'recall' => 0.9, 'f1' => 0.79, 'n' => 75], 'by_program' => [], 'students' => 15],
                'similarity_only' => ['overall' => ['accuracy' => 0.7, 'precision' => 0.6, 'recall' => 0.8, 'f1' => 0.69, 'n' => 75], 'by_program' => [], 'students' => 15]],
            'model' => $result === 'updated' ? ['trained_at' => '2026-11-22T01:00:00+00:00', 'model_sha256' => str_repeat('a', 64), 'synthetic' => false] : null];
        Http::fake(['*/ml/train' => Http::sequence()->push($report('updated'))->push($report('not_reliable'))->push(['detail' => 'boom'], 500)]);
        $this->actingAs($this->admin());

        $this->postJson('/api/v1/recommendation-learning/update')->assertOk()->assertJsonPath('data.result', 'updated');
        Http::assertSent(function (ClientRequest $request) {
            if (! str_ends_with($request->url(), '/ml/train')) {
                return false;
            }
            $row = $request['rows'][0];

            return count($request['rows']) === 75 && $request['min_per_class'] === 30 && $row['synthetic'] === false
                && array_keys($row) === ['student', 'program', 'similarity', 'distance_km', 'keyword_overlap', 'label', 'synthetic']
                && $row['keyword_overlap'] === 0.5;
        });
        $this->assertDatabaseHas('ranker_runs', ['result' => 'updated', 'model_sha256' => str_repeat('a', 64), 'suitable' => 30, 'not_suitable' => 45, 'students' => 15]);

        $this->postJson('/api/v1/recommendation-learning/update')->assertOk()->assertJsonPath('data.result', 'not_reliable')
            ->assertJsonPath('data.metrics.similarity_only.overall.f1', 0.69);
        $this->postJson('/api/v1/recommendation-learning/update')->assertOk()->assertJsonPath('data.result', 'failed');
        $this->assertSame(['failed', 'not_reliable', 'updated'], DB::table('ranker_runs')->orderByDesc('id')->pluck('result')->all());
        $this->getJson('/api/v1/recommendation-learning')->assertJsonCount(3, 'history')->assertJsonPath('last_run.result', 'failed');
    }

    public function test_test_data_needs_its_switch_and_never_counts_as_real_judgments(): void
    {
        config(['matching.allow_test_model' => false]);
        $this->actingAs($this->admin())->postJson('/api/v1/recommendation-learning/update', ['test_data' => true])->assertUnprocessable();
        $this->artisan('ml:retrain', ['--test-data' => true])->assertExitCode(2);

        $close = $this->scorableOpportunity([4, 3], [7.0831, 125.6128]);   // cosine 0.8
        $far = $this->scorableOpportunity([3, 4], [7.2731, 125.6128]);     // cosine 0.6
        $labels = [];
        for ($i = 0; $i < 40; $i++) { // 40 students, each with one suitable and one not-suitable pair
            $enrollment = StudentEnrollment::factory()->create(['is_synthetic' => true]);
            $this->scorableStudent($enrollment);
            $labels[] = $this->syntheticLabel($enrollment, $far, false, 'FAR-'.$i);
            $labels[] = $this->syntheticLabel($enrollment, $close, true, 'CLOSE-'.$i);
        }
        $labels[] = $this->syntheticLabel($enrollment, null, true, 'NO-OPP');       // opportunity not imported: skipped
        $labels[] = $this->syntheticLabel($enrollment, $close, null, 'FOR-REVIEW'); // no label: never used
        DB::table('coordinator_labels')->insert($labels);
        config(['matching.allow_test_model' => true]);
        Http::fake(['*/ml/train' => Http::response(['result' => 'not_reliable', 'reason' => 'x', 'counts' => [], 'metrics' => null, 'fallback' => null])]);

        $this->assertSame(['labelled' => 81, 'used' => 80, 'skipped' => 1], app(RecommendationLearning::class)->testDataCoverage());
        $this->postJson('/api/v1/recommendation-learning/update', ['test_data' => true])->assertOk()->assertJsonPath('data.used_test_data', true)
            ->assertJsonPath('data.suitable', 40)->assertJsonPath('data.not_suitable', 40); // every usable label, no cap
        $near = Haversine::kilometers(...self::STUDENT_AT, ...[7.0831, 125.6128]);
        Http::assertSent(function (ClientRequest $request) use ($near) {
            $rows = collect($request['rows']);
            $suitable = $rows->firstWhere('label', 1);

            return $rows->count() === 80 && $rows->every(fn ($row) => $row['synthetic'] === true)
                && $rows->where('label', 1)->every(fn ($row) => abs($row['similarity'] - 0.8) < 1e-12)
                && $rows->where('label', 0)->every(fn ($row) => abs($row['similarity'] - 0.6) < 1e-12)
                && abs($suitable['distance_km'] - $near) < 1e-9 && $near > 1 && $near < 1.2 // the system's distance, not the file's 999
                && $rows->every(fn ($row) => $row['similarity'] !== 0.1234);
        });
        $this->assertSame(['suitable' => 0, 'not_suitable' => 0, 'uncertain' => 0], app(RecommendationLearning::class)->counts()['overall']);
    }

    public function test_keyword_overlap_counts_listed_skills_even_without_a_level(): void
    {
        $enrollment = StudentEnrollment::factory()->create(['is_synthetic' => true]);
        [$listed, $missing] = [Competency::factory()->create(), Competency::factory()->create()];
        $this->scorableStudent($enrollment, $listed);
        $opportunity = $this->scorableOpportunity([1, 0], [7.0731, 125.6128], [$listed, $missing]);
        DB::table('coordinator_labels')->insert([$this->syntheticLabel($enrollment, $opportunity, true, 'KO-1')]);

        $row = app(RecommendationLearning::class)->testRows()[0];
        $this->assertSame(0.5, $row['keyword_overlap']);
        $this->assertEqualsWithDelta(1.0, $row['similarity'], 1e-12);
        $this->assertEqualsWithDelta(0.0, $row['distance_km'], 1e-9);
    }

    public function test_a_skill_is_matched_by_name_when_practice_and_real_data_keep_their_own_copy(): void
    {
        $enrollment = StudentEnrollment::factory()->create(['is_synthetic' => true]);
        $this->scorableStudent($enrollment, Competency::factory()->create(['name' => 'Numerical Skills', 'is_synthetic' => true]));
        $opportunity = $this->scorableOpportunity([1, 0], self::STUDENT_AT, [Competency::factory()->create(['name' => 'Numerical skills', 'is_synthetic' => false])]);
        DB::table('coordinator_labels')->insert([$this->syntheticLabel($enrollment, $opportunity, true, 'NAME-1')]);

        $this->assertSame(1.0, app(RecommendationLearning::class)->testRows()[0]['keyword_overlap']);
    }

    public function test_refusals_for_agreement_or_slots_and_older_labels_of_a_pair_are_not_trained_on(): void
    {
        $enrollment = StudentEnrollment::factory()->create(['is_synthetic' => true]);
        $this->scorableStudent($enrollment);
        [$expired, $full, $judgedTwice] = array_map(fn () => $this->scorableOpportunity([1, 0], self::STUDENT_AT), range(1, 3));
        DB::table('coordinator_labels')->insert([
            ['moa_valid' => 0] + $this->syntheticLabel($enrollment, $expired, false, 'MOA'),
            ['has_slot' => 0] + $this->syntheticLabel($enrollment, $full, false, 'SLOT'),
            $this->syntheticLabel($enrollment, $judgedTwice, true, 'FIRST'),
            $this->syntheticLabel($enrollment, $judgedTwice, false, 'CHANGED'),
        ]);

        $this->assertSame([0], array_column(app(RecommendationLearning::class)->testRows(), 'label')); // the changed judgment only
        $this->assertSame(['labelled' => 4, 'used' => 1, 'skipped' => 3], app(RecommendationLearning::class)->testDataCoverage());
    }

    public function test_rotation_program_labels_are_kept_but_left_out_of_training(): void
    {
        config(['internmatch.rotation.programs' => ['BSCRIM']]);
        $crim = Program::where('code', 'BSCRIM')->first() ?? Program::factory()->create(['code' => 'BSCRIM']);
        $rotation = StudentEnrollment::factory()->create(['is_synthetic' => true, 'program_term_id' => ProgramTerm::factory()->create(['program_id' => $crim->id])->id]);
        $ranked = StudentEnrollment::factory()->create(['is_synthetic' => true]);
        foreach ([$rotation, $ranked] as $enrollment) {
            $this->scorableStudent($enrollment);
        }
        $opportunity = $this->scorableOpportunity([1, 0], self::STUDENT_AT);
        DB::table('coordinator_labels')->insert([$this->syntheticLabel($rotation, $opportunity, false, 'ROT-1'), $this->syntheticLabel($ranked, $opportunity, true, 'RANK-1')]);

        $rows = app(RecommendationLearning::class)->testRows();
        $this->assertCount(1, $rows);
        $this->assertSame('T'.$ranked->student_id, $rows[0]['student']);
        $this->assertDatabaseHas('coordinator_labels', ['source_id' => 'ROT-1']);
    }

    public function test_a_rotation_program_has_its_own_model_from_its_own_judgments(): void
    {
        config(['matching.label_source' => 'auto']);
        $enrollment = StudentEnrollment::factory()->create();
        $code = $enrollment->programTerm->program->code;
        config(['internmatch.rotation.programs' => [$code]]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);
        $judge = fn (string $as, int $n) => collect(range(1, $n))->each(fn () => $this->judge(StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id]), $as));
        $learning = app(RecommendationLearning::class);
        $judge('suitable', 30);
        $judge('unsuitable', 29);
        $this->judge(StudentEnrollment::factory()->create(), 'unsuitable'); // another program never counts for this one
        $this->assertSame(['suitable' => 30, 'not_suitable' => 29, 'required' => 30], $learning->judgmentProgress(true));
        $this->assertFalse($learning->hasNewJudgments(true));

        $off = ['active' => false, 'card' => null, 'reason' => 'No trained model is installed.'];
        $main = ['active' => true, 'card' => ['synthetic' => false, 'label_source' => 'final_list', 'programs' => ['BSA']]];
        Http::fake(['*/recommendations/ml/status' => Http::response($main + ['rotation' => $off]),
            '*/ml/train' => Http::response(['result' => 'updated', 'reason' => null, 'metrics' => [], 'fallback' => null, 'model' => ['trained_at' => now()->toIso8601String(), 'model_sha256' => 'x']])]);
        $this->actingAs($coordinator)->getJson('/api/v1/matching-model')->assertJsonPath('active', false)->assertJsonPath('reason', 'rotation')
            ->assertJsonPath('learning', 'not_enough_judgments')->assertJsonPath('judgments.not_suitable', 29);
        // The main model does not rank this program, so its line is not shown here.
        $this->getJson('/api/v1/recommendation-learning')->assertJsonPath('ranking', ['mode' => 'similarity', 'test_mode' => false, 'label_source' => 'judgments']);

        $judge('unsuitable', 1);
        $this->assertSame('final_list', RecommendationLearning::labelSource()); // the main model still waits for its own
        $this->artisan('ml:retrain --if-new-judgments')->expectsOutputToContain('Station rotation programs')->assertSuccessful();
        Http::assertSent(fn (ClientRequest $request) => str_ends_with($request->url(), '/ml/train') && $request['group'] === 'rotation'
            && $request['label_source'] === 'judgments' && count($request['rows']) === 60 && array_unique(array_column($request['rows'], 'program')) === [$code]);
        $this->assertDatabaseCount('ranker_runs', 1);
        $this->assertDatabaseHas('ranker_runs', ['program_group' => 'rotation', 'result' => 'updated', 'suitable' => 30, 'not_suitable' => 30]);
        $this->travel(5)->minutes();
        DB::table('ranker_runs')->update(['started_at' => now()]); // the judgments above were made in the same second
        $this->artisan('ml:retrain --if-new-judgments')->expectsOutputToContain('No update needed')->assertSuccessful();

        Http::swap(new Factory);
        $scores = ['precision' => 0.6, 'recall' => 0.7, 'f1' => 0.65, 'n' => 60];
        Http::fake(['*/recommendations/ml/status' => Http::response($main + ['rotation' => ['active' => true, 'curve' => ['intercept' => -9.0, 'slope' => 12.0], 'inputs' => [],
            'card' => ['synthetic' => false, 'label_source' => 'judgments', 'trained_at' => '2026-12-29T01:30:00+00:00', 'metrics' => ['model' => ['overall' => $scores, 'by_program' => [$code => $scores]]]]]])]);
        $page = $this->getJson('/api/v1/matching-model')->assertJsonPath('active', true)->assertJsonPath('label_source', 'judgments')
            ->assertJsonPath('metrics.f1', 0.65)->assertJsonPath('suitable', 30)->assertJsonPath('rotation.students', 0);
        $this->assertCount(60, $page->json('points'));
        $this->getJson('/api/v1/matching-model?include_synthetic=1')->assertJsonPath('active', false)->assertJsonPath('reason', 'rotation');
        $this->getJson('/api/v1/recommendation-learning')->assertJsonPath('ranking.mode', 'learned');
    }

    public function test_cosine_matches_the_ai_service(): void
    {
        $this->assertSame(0.6, RecommendationLearning::cosine([1, 0, 0], [3, 4, 0]));
        $this->assertEqualsWithDelta(1 / sqrt(2), RecommendationLearning::cosine([2, 0], [5, 5]), 1e-15);
        $this->assertSame(-1.0, RecommendationLearning::cosine([1, 0], [-2, 0]));
    }

    public function test_command_runs_the_same_action_and_overlapping_runs_are_refused(): void
    {
        $this->cohort(students: 2);
        $this->artisan('ml:retrain')->expectsOutputToContain('there are not enough judgments yet')->assertSuccessful();
        $this->assertDatabaseHas('ranker_runs', ['source' => 'command', 'user_id' => null, 'result' => 'not_enough_data']);

        $lock = Cache::lock('recommendation-learning', 60);
        $lock->get();
        $this->actingAs($this->admin())->postJson('/api/v1/recommendation-learning/update')->assertStatus(409);
        $lock->release();
    }

    public function test_fallback_evaluation_by_hand(): void
    {
        $row = fn (string $student, float $similarity, ?float $distance, float $overlap, int $label) => compact('student', 'similarity', 'overlap', 'label')
            + ['distance_km' => $distance, 'keyword_overlap' => $overlap, 'program' => 'BSA'];
        $rows = [$row('A', .9, 9, .2, 1), $row('A', .8, 1, .9, 0), $row('A', .7, 2, .8, 1), $row('A', .2, 3, .1, 0), $row('B', .5, 3, .1, 1)];
        $result = app(RecommendationLearning::class)->fallbackEvaluation($rows);
        $this->assertSame(1, $result['students']); // B has no not-suitable label
        $this->assertEqualsWithDelta(2 / 3, $result['similarity']['precision_at_3'], 1e-9);
        $this->assertEqualsWithDelta(1.0, $result['similarity']['recall_at_3'], 1e-9);
        $this->assertEqualsWithDelta((1 + 1 / 2) / (1 + 1 / log(3, 2)), $result['similarity']['ndcg_at_3'], 1e-9);
        $this->assertEqualsWithDelta(1 / 3, $result['distance_only']['precision_at_3'], 1e-9);
        $this->assertNull(app(RecommendationLearning::class)->fallbackEvaluation([$rows[4]]));
    }

    public function test_ineligible_opportunities_never_reach_ranking(): void
    {
        $student = StudentEnrollment::factory()->create();
        StudentCompetency::factory()->create(['student_id' => $student->student_id]);
        $make = function (array $opportunity = [], array $moa = [], int $capacity = 2) use ($student) {
            $item = Opportunity::factory()->create($opportunity + ['academic_term_id' => $student->programTerm->academic_term_id, 'status' => 'published']);
            $item->programs()->attach($student->programTerm->program_id, ['capacity' => $capacity]);
            DB::table('host_program_capacity')->insert(['host_establishment_id' => $item->host_establishment_id, 'program_id' => $student->programTerm->program_id, 'academic_term_id' => $student->programTerm->academic_term_id, 'capacity' => 2]);
            Moa::factory()->create($moa + ['host_establishment_id' => $item->host_establishment_id, 'status' => 'active', 'effective_on' => today()->subYear(), 'expires_on' => today()->addYear()])
                ->programs()->attach($student->programTerm->program_id);
            DB::table('embeddings')->insert(app(SemanticEmbeddings::class)->key($item) + ['vector' => json_encode(array_fill(0, 768, 0.1)), 'generated_at' => now()]);

            return $item;
        };
        $eligible = $make();
        $make(moa: ['expires_on' => today()->subDay()]);   // expired agreement
        $make(capacity: 0);                                 // no slot left for the program
        $make(opportunity: ['status' => 'closed']);         // not active
        DB::table('embeddings')->insert(app(SemanticEmbeddings::class)->key($student->student) + ['vector' => json_encode(array_fill(0, 768, 0.1)), 'generated_at' => now()]);
        Http::fake(['*/recommendations/ml' => Http::response(['model_name' => config('matching.model'), 'model_version' => config('matching.revision'),
            'ranking_method' => 'cosine_fallback', 'data' => [['id' => $eligible->id, 'similarity_score' => 0.7]]])]);

        $this->actingAs($student->student->user)->postJson('/api/v1/enrollments/'.$student->id.'/recommendations')->assertOk()->assertJsonCount(1, 'data');
        Http::assertSent(fn (ClientRequest $request) => array_column($request['candidates'], 'id') === [$eligible->id]);
    }

    public function test_the_same_student_and_opportunity_judged_on_two_lists_is_one_label(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $first = $this->judge($enrollment, 'suitable');
        $again = (array) DB::table('recommendations')->find($first);
        unset($again['id']);
        $second = DB::table('recommendations')->insertGetId([...$again, 'generation_id' => (string) Str::uuid()]);
        $this->judgeRecommendation($second, 'unsuitable');
        $this->assertSame(['suitable' => 0, 'not_suitable' => 1, 'uncertain' => 0], app(RecommendationLearning::class)->counts()['overall']);
    }

    public function test_a_practice_model_is_only_mentioned_while_test_data_is_shown(): void
    {
        config(['matching.reranker' => 'auto']);
        Http::fake(['*/recommendations/ml/status' => Http::response(['active' => true, 'card' => ['synthetic' => true]])]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->actingAs($coordinator)->getJson('/api/v1/recommendation-learning')->assertOk()
            ->assertJsonPath('ranking', ['mode' => 'similarity', 'test_mode' => false, 'label_source' => 'judgments']);
        $this->getJson('/api/v1/recommendation-learning?include_synthetic=1')->assertOk()
            ->assertJsonPath('ranking', ['mode' => 'learned', 'test_mode' => true, 'label_source' => 'judgments']);
    }

    private function fakeModel(bool $synthetic, string $program = 'BSIT'): void
    {
        Cache::flush();
        Http::swap(new Factory);
        Http::fake(['*/recommendations/ml/status' => Http::response(['active' => true, 'reason' => null, 'curve' => ['intercept' => -9.5, 'slope' => 12.5],
            'inputs' => [['feature' => 'similarity_score', 'weight' => 12.5, 'mean' => 0.7, 'fill' => null], ['feature' => 'distance_km', 'weight' => 0.5, 'mean' => 0, 'fill' => 0],
                ['feature' => 'program='.$program, 'weight' => 2, 'mean' => 0.25, 'fill' => null]],
            'card' => ['trained_at' => '2026-12-27T09:35:53+00:00', 'synthetic' => $synthetic, 'counts' => ['suitable' => 140, 'not_suitable' => 160], 'programs' => ['BSIT'],
                'metrics' => ['model' => ['overall' => ['accuracy' => 0.8, 'precision' => 0.79123, 'recall' => 0.8, 'f1' => 0.79, 'n' => 300],
                    'by_program' => [$program => ['precision' => 0.61, 'recall' => 0.7, 'f1' => 0.65, 'n' => 2], 'OTHER' => ['precision' => 0.1, 'recall' => 0.1, 'f1' => 0.1, 'n' => 298]]]]]])]);
    }

    public function test_matching_model_page_shows_the_model_that_ranks_what_the_viewer_sees(): void
    {
        config(['matching.allow_test_model' => true]);
        $real = StudentEnrollment::factory()->create();
        $this->judge($real, 'suitable', similarity: 0.8123);
        $this->judge($real, 'unsuitable', similarity: 0.41);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($real->programTerm->program_id);
        $this->actingAs($coordinator);

        // Trained on real judgments: active, only the coordinator's own program, and nothing that names a student.
        $code = $real->programTerm->program->code;
        $this->judge(StudentEnrollment::factory()->create(), 'suitable', similarity: 0.99); // another program
        $this->fakeModel(synthetic: false, program: $code);
        $page = $this->getJson('/api/v1/matching-model')->assertOk()->assertJsonPath('active', true)->assertJsonPath('practice', false)
            ->assertJsonPath('program', $code)
            ->assertJsonPath('suitable', 1)->assertJsonPath('not_suitable', 1)->assertJsonPath('metrics', ['precision' => 0.61, 'recall' => 0.7, 'f1' => 0.65])
            ->assertJsonPath('curve.slope', 12.5)->assertJsonCount(1, 'by_program')->assertJsonPath('by_program.0.program', $code);
        // Moved from the average of all programs to this one: the program (2 x 0.75) and the distance (0.5 x average km).
        $km = collect(app(RecommendationLearning::class)->realRows())->where('program', $code)->avg(fn ($row) => $row['distance_km'] ?? 0);
        $this->assertEqualsWithDelta(-9.5 + 1.5 + 0.5 * $km, $page->json('curve.intercept'), 0.0001);
        $this->assertSame([['similarity' => 0.41, 'suitable' => false], ['similarity' => 0.812, 'suitable' => true]], $page->json('points'));

        // The model has no results for this program, or the program is placed by station rotation: it says so.
        $this->fakeModel(synthetic: false);
        $this->getJson('/api/v1/matching-model')->assertJsonPath('active', false)->assertJsonPath('reason', 'no_results')->assertJsonPath('metrics', null)->assertJsonPath('by_program', []);
        config(['internmatch.rotation.programs' => [$code]]);
        $this->getJson('/api/v1/matching-model')->assertJsonPath('active', false)->assertJsonPath('reason', 'rotation')->assertJsonPath('metrics', null)
            ->assertJsonPath('rotation', ['students' => 0, 'stations' => 0, 'least' => 0, 'most' => 0, 'by_station' => []]);
        // Two students at one station, one of them also at another; a test student is not counted.
        $term = ProgramTerm::whereHas('program', fn ($q) => $q->where('code', $code))->firstOrFail();
        [$one, $two] = StudentEnrollment::factory()->count(2)->create(['program_term_id' => $term->id])->all();
        $test = StudentEnrollment::factory()->create(['program_term_id' => $term->id, 'is_synthetic' => true]);
        $stations = Opportunity::factory()->count(2)->create()->all();
        foreach ([[$one, 0], [$two, 0], [$two, 1], [$test, 1]] as [$enrollment, $at]) {
            Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'opportunity_id' => $stations[$at]->id, 'host_establishment_id' => $stations[$at]->host_establishment_id, 'status' => 'completed', 'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => now()->subMonth(), 'ends_on' => now(), 'completed_at' => now()]);
        }
        $this->getJson('/api/v1/matching-model')->assertJsonPath('rotation', ['students' => 2, 'stations' => 2, 'least' => 1, 'most' => 2, 'by_station' => [
            ['name' => $stations[0]->hostEstablishment->name, 'students' => 2], ['name' => $stations[1]->hostEstablishment->name, 'students' => 1]]]);
        config(['internmatch.rotation.programs' => []]);

        // Trained on test labels: never shown with real data, and never with its numbers.
        $this->fakeModel(synthetic: true, program: $code);
        $this->getJson('/api/v1/matching-model')->assertOk()->assertJsonPath('active', false)->assertJsonPath('practice', false)
            ->assertJsonPath('suitable', 1)->assertJsonPath('not_suitable', 1)->assertJsonPath('required', 30)->assertJsonPath('metrics', null)
            ->assertJsonPath('curve', null)->assertJsonPath('points', [])->assertJsonPath('reason', 'not_enough_judgments');
        $this->getJson('/api/v1/matching-model?include_synthetic=1')->assertOk()->assertJsonPath('active', true)->assertJsonPath('practice', true)
            ->assertJsonPath('points', []);

        foreach ([Role::Dean, Role::Student, Role::Supervisor] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create())->getJson('/api/v1/matching-model')->assertForbidden();
        }
    }

    public function test_matching_model_page_explains_its_results_with_the_viewers_own_program_only(): void
    {
        config(['matching.allow_test_model' => true]);
        $real = StudentEnrollment::factory()->create();
        $code = $real->programTerm->program->code;
        $this->judge($real, 'suitable', similarity: 0.8);
        $this->judge($real, 'unsuitable', similarity: 0.6);
        $first = DB::table('recommendations')->where('student_enrollment_id', $real->id)->orderBy('id')->first();
        DB::table('recommendations')->where('id', $first->id)->update(['rank' => 1, 'ranking_method' => 'logistic_regression']);
        DB::table('recommendations')->where('student_enrollment_id', $real->id)->where('id', '<>', $first->id)
            ->update(['generation_id' => $first->generation_id, 'rank' => 4, 'ranking_method' => 'logistic_regression']);
        DB::table('recommendation_generations')->updateOrInsert(['generation_id' => $first->generation_id], ['student_enrollment_id' => $real->id, 'created_by' => $this->admin()->id, 'generated_at' => now()]);
        $this->judge(StudentEnrollment::factory()->create(), 'suitable', similarity: 0.99); // another program

        // 10 checked: 2 right, 1 wrong, 1 missed, 6 rightly left out.
        $mine = ['n' => 10, 'accuracy' => 0.8, 'precision' => 2 / 3, 'recall' => 2 / 3, 'f1' => 2 / 3];
        $other = ['n' => 90, 'accuracy' => 0.1, 'precision' => 0.1, 'recall' => 0.1, 'f1' => 0.1];
        $metrics = ['model' => ['overall' => $other, 'by_program' => [$code => $mine, 'OTHER' => $other]]];
        $run = fn (array $set) => DB::table('ranker_runs')->insert($set + ['source' => 'automatic', 'used_test_data' => false, 'result' => 'updated', 'label_source' => 'judgments', 'program_group' => 'main', 'metrics' => json_encode($metrics), 'started_at' => now()]);
        $run([]);
        $run(['used_test_data' => true]);
        $run(['program_group' => 'rotation']);
        $run(['metrics' => json_encode(['model' => ['overall' => $other, 'by_program' => ['OTHER' => $other]]])]);

        Http::fake(['*/recommendations/ml/status' => Http::response(['active' => true, 'curve' => ['intercept' => -9, 'slope' => 10],
            'inputs' => [['feature' => 'similarity_score', 'weight' => 10, 'mean' => 0.7, 'fill' => null], ['feature' => 'program='.$code, 'weight' => 2, 'mean' => 0.5, 'fill' => null]],
            'card' => ['trained_at' => '2026-12-27T09:35:53+00:00', 'synthetic' => false, 'counts' => ['suitable' => 2, 'not_suitable' => 1], 'metrics' => $metrics]])]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($real->programTerm->program_id);

        $page = $this->actingAs($coordinator)->getJson('/api/v1/matching-model')->assertOk()->assertJsonPath('active', true)
            ->assertJsonPath('metrics.outcomes', ['right' => 2, 'wrong' => 1, 'missed' => 1, 'left_out' => 6])->assertJsonPath('metrics.checked', 10)
            ->assertJsonCount(1, 'history')->assertJsonPath('history.0.metrics.f1', 0.6667)
            ->assertJsonPath('looks_at', [['feature' => 'similarity_score', 'influence' => 1, 'known' => 2, 'of' => 2]]) // 10 x a spread of 0.1
            ->assertJsonPath('suggestions.students', 1)->assertJsonPath('suggestions.by_ai', 1)->assertJsonCount(1, 'suggestions.companies')
            ->assertJsonPath('suggestions.companies.0.students', 1);
        $this->assertStringNotContainsString($real->student->user->name, $page->getContent());
    }

    public function test_the_final_list_can_be_what_the_real_model_learns_from(): void
    {
        config(['matching.label_source' => 'final_list', 'internmatch.rotation.programs' => ['BSCRIM']]);
        $placed = StudentEnrollment::factory()->create();
        $here = $this->judge($placed, 'unsuitable', similarity: 0.7); // the judgment does not matter here, only the placement
        $this->judge($placed, 'suitable', similarity: 0.6);
        $opportunity = Opportunity::find(DB::table('recommendations')->where('id', $here)->value('opportunity_id'));
        Placement::factory()->create(['student_enrollment_id' => $placed->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $opportunity->host_establishment_id, 'status' => 'approved']);
        $this->judge(StudentEnrollment::factory()->create(['program_term_id' => $placed->program_term_id]), 'suitable'); // no placement: no label
        $test = StudentEnrollment::factory()->create(['program_term_id' => $placed->program_term_id, 'is_synthetic' => true]);
        $this->judge($test, 'suitable'); // test student: never used

        $rows = app(RecommendationLearning::class)->trainingRows();
        $this->assertSame([[0.7, 1], [0.6, 0]], array_map(fn ($r) => [$r['similarity'], $r['label']], $rows));
        $this->assertFalse($rows[0]['synthetic']);

        Http::fake(['*/recommendations/ml/status' => Http::response(['active' => false, 'card' => null])]);
        $this->actingAs($this->admin())->getJson('/api/v1/matching-model')->assertOk()->assertJsonPath('label_source', 'final_list')
            ->assertJsonPath('suitable', 1)->assertJsonPath('not_suitable', 1)->assertJsonPath('not_counted', 0);
        $this->postJson('/api/v1/recommendation-learning/update')->assertOk()->assertJsonPath('data.label_source', 'final_list')->assertJsonPath('data.result', 'not_enough_data');
        $this->getJson('/api/v1/recommendation-learning')->assertJsonPath('training', ['source' => 'final_list', 'suitable' => 1, 'not_suitable' => 1]);
    }

    public function test_the_real_model_learns_from_judgments_as_soon_as_there_are_enough(): void
    {
        config(['matching.label_source' => 'auto', 'internmatch.rotation.programs' => ['BSCRIM']]);
        $learning = app(RecommendationLearning::class);
        $term = StudentEnrollment::factory()->create()->program_term_id;
        $judge = fn (string $as, int $n) => collect(range(1, $n))->each(fn () => $this->judge(StudentEnrollment::factory()->create(['program_term_id' => $term]), $as));
        $judge('suitable', 30);
        $judge('unsuitable', 29);
        $this->assertSame('final_list', RecommendationLearning::labelSource());
        $this->assertFalse($learning->hasNewJudgments());
        $judge('unsuitable', 1);
        $this->assertSame('judgments', RecommendationLearning::labelSource());
        $this->assertCount(60, $learning->trainingRows());

        // The daily check trains once, then again only after a new judgment.
        Http::fake(['*/ml/train' => Http::response(['result' => 'updated', 'reason' => null, 'metrics' => [], 'fallback' => null, 'model' => ['trained_at' => now()->toIso8601String(), 'model_sha256' => 'x']])]);
        $this->artisan('ml:retrain --if-new-judgments')->expectsOutputToContain('Coordinator judgments')->assertSuccessful();
        $this->travel(5)->minutes();
        DB::table('ranker_runs')->update(['started_at' => now()]);
        $this->travel(5)->minutes();
        $this->artisan('ml:retrain --if-new-judgments')->expectsOutputToContain('No update needed')->assertSuccessful();
        $this->assertDatabaseCount('ranker_runs', 1);
        $judge('suitable', 1);
        $this->artisan('ml:retrain --if-new-judgments')->assertSuccessful();
        $this->assertDatabaseCount('ranker_runs', 2);
    }

    public function test_a_judgment_set_aside_is_kept_but_never_counted_and_can_be_judged_again(): void
    {
        $enrollment = StudentEnrollment::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);
        $rec = $this->judge($enrollment, 'suitable', by: $coordinator);
        DB::table('placement_judgments')->update(['set_aside_at' => now(), 'set_aside_reason' => 'Confirmed in bulk']);

        $this->assertSame([], app(RecommendationLearning::class)->realRows());
        $this->actingAs($coordinator)->getJson('/api/v1/recommendation-reviews')->assertJsonPath('counts', ['all' => 1, 'reviewed' => 0, 'unreviewed' => 1])->assertJsonPath('data.0.history', []);
        $this->postJson('/api/v1/recommendation-reviews/confirm', ['answers' => [['id' => $rec, 'judgment' => 'unsuitable']], 'confirm' => true])->assertJsonPath('data.saved', 1);
        $this->assertDatabaseCount('placement_judgments', 2);
        $this->assertSame([0], array_column(app(RecommendationLearning::class)->realRows(), 'label'));
    }

    public function test_real_and_test_models_are_each_shown_in_their_own_view(): void
    {
        $card = fn (bool $test, float $f1) => ['active' => true, 'curve' => ['intercept' => -9.5, 'slope' => 12.5], 'card' => ['synthetic' => $test, 'label_source' => $test ? 'judgments' : 'final_list',
            'trained_at' => $test ? 'a' : 'b', 'counts' => ['suitable' => 40, 'not_suitable' => 50], 'metrics' => ['model' => ['overall' => ['precision' => .5, 'recall' => .5, 'f1' => $f1],
                'by_program' => ['BSA' => ['precision' => .1, 'recall' => .2, 'f1' => .3, 'n' => 9], 'BSIT' => ['precision' => .1, 'recall' => .2, 'f1' => .3, 'n' => 9, 'top3' => .91111, 'top3_guess' => .3, 'top3_students' => 90]]]]]];
        Http::fake(['*/recommendations/ml/status' => Http::response($card(false, .35) + ['test' => $card(true, .79)])]);
        $this->actingAs($this->admin())->getJson('/api/v1/matching-model')->assertJsonPath('active', true)->assertJsonPath('practice', false)
            ->assertJsonPath('label_source', 'final_list')->assertJsonPath('metrics.f1', .35)->assertJsonPath('by_program.0', ['program' => 'BSA', 'matches' => 9, 'precision' => .1, 'recall' => .2, 'f1' => .3])
            ->assertJsonPath('by_program.1.top3', .9111)->assertJsonPath('by_program.1.top3_guess', .3)->assertJsonPath('by_program.1.top3_students', 90);
        $this->getJson('/api/v1/matching-model?include_synthetic=1')->assertJsonPath('practice', true)->assertJsonPath('metrics.f1', .79);
    }

    public function test_matching_model_page_says_why_no_model_is_used(): void
    {
        $this->actingAs($this->admin());
        Http::fake(['*/recommendations/ml/status' => Http::response(['detail' => 'down'], 500)]);
        $this->getJson('/api/v1/matching-model')->assertOk()->assertJsonPath('active', false)->assertJsonPath('reason', 'service_unavailable')->assertJsonPath('suitable', 0);

        Cache::flush();
        Http::swap(new Factory);
        Http::fake(['*/recommendations/ml/status' => Http::response(['active' => false, 'reason' => 'No trained model is installed.', 'card' => null, 'curve' => null])]);
        $this->cohort(students: 15); // 30 suitable, 45 not suitable
        $this->getJson('/api/v1/matching-model')->assertJsonPath('reason', 'not_trained')->assertJsonPath('metrics', null);
        DB::table('ranker_runs')->insert(['source' => 'admin', 'result' => 'not_reliable', 'used_test_data' => false, 'suitable' => 30, 'not_suitable' => 45,
            'metrics' => json_encode(['model' => ['overall' => ['precision' => 0.6, 'recall' => 0.5, 'f1' => 0.55]]]), 'started_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
        $this->getJson('/api/v1/matching-model')->assertJsonPath('active', false)->assertJsonPath('reason', 'not_better')->assertJsonPath('metrics.f1', 0.55);
    }
}
