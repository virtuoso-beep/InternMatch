<?php

namespace App\Services;

use App\Models\Opportunity;
use App\Models\Recommendation;
use App\Models\Student;
use App\Models\User;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

/**
 * Recommendation learning (spec §9, Development Guide Phase 9).
 *
 * Labels are approved coordinator judgments on real (non-test) students: suitable and not suitable train and
 * evaluate; uncertain is counted and reported but excluded. Only the latest approved judgment per
 * recommendation counts. Training happens only with at least 30 suitable and 30 not-suitable labels; the AI
 * service then evaluates with leave-one-student-out and installs the model only if it is better than
 * similarity alone and every program has both labels. Every run is recorded in ranker_runs.
 *
 * With config matching.label_source = 'final_list' the labels are real placements instead (see placedRows). Results
 * then say how well the model finds the company on the final placement list, not how well it agrees with judgments.
 *
 * Programs placed by station rotation (BSCRIM) have a second, separate model that learns only from real judgments
 * ("which stations fit this student"), with the same 30/30 rule and test. The rotation still places the students.
 *
 * Test data (synthetic coordinator labels) can be used only when ML_ALLOW_SYNTHETIC_MODEL is on; a test run uses
 * every labelled synthetic record and the same 30/30 rule. Test data never counts toward the real judgments.
 */
class RecommendationLearning
{
    public const MIN_PER_CLASS = 30;

    /** Latest approved judgment per student and opportunity on real students (no duplicates), with what training needs. */
    public function realJudgments(?array $programIds = null): Collection
    {
        return DB::table('placement_judgments as j')
            ->joinSub(RecommendationReview::latestJudgmentIds(), 'latest', 'latest.id', '=', 'j.id')
            ->join('recommendations as r', 'r.id', '=', 'j.recommendation_id')
            ->join('student_enrollments as e', 'e.id', '=', 'r.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->join('programs as p', 'p.id', '=', 'pt.program_id')
            ->where('e.is_synthetic', false)
            ->when($programIds !== null, fn ($q) => $q->whereIn('pt.program_id', $programIds))
            ->orderBy('j.id')
            ->get(['j.judgment', 'j.reason', 'r.similarity_score', 'r.distance_km', 'r.snapshot', 'e.student_id', 'p.id as program_id', 'p.code as program', 'j.recommendation_id']);
    }

    /** Live counts per program and overall (suitable, not suitable, uncertain). */
    public function counts(?array $programIds = null): array
    {
        $judgments = $this->realJudgments($programIds);
        $count = fn (Collection $rows) => [
            'suitable' => $rows->where('judgment', 'suitable')->count(),
            'not_suitable' => $rows->where('judgment', 'unsuitable')->count(),
            'uncertain' => $rows->where('judgment', 'uncertain')->count(),
        ];
        $byProgram = $judgments->groupBy('program')->map($count);
        if ($programIds !== null) { // every assigned program is listed, with zeros when it has no judgments yet
            foreach (DB::table('programs')->whereIn('id', $programIds)->pluck('code') as $code) {
                $byProgram[$code] ??= ['suitable' => 0, 'not_suitable' => 0, 'uncertain' => 0];
            }
        }
        $byProgram = $byProgram->sortKeys();

        return ['overall' => $count($judgments), 'by_program' => $byProgram->all(), 'required' => self::MIN_PER_CLASS];
    }

    /** Training rows from real judgments (suitable / not suitable only), of the main or of the rotation programs. */
    public function realRows(bool $rotation = false): array
    {
        $judgments = $this->realJudgments()->whereIn('judgment', ['suitable', 'unsuitable'])->filter(fn ($j) => self::isRotation($j->program) === $rotation);
        $saved = $judgments->mapWithKeys(fn ($j) => [$j->recommendation_id => (json_decode((string) $j->snapshot, true) ?: [])['competencies'] ?? []]);
        // Lists saved without skills: the same skills the coordinator saw.
        $now = Recommendation::with(['opportunity.competencies', 'studentEnrollment.student.studentCompetencies.competency'])
            ->findMany($saved->filter(fn ($skills) => $skills === [])->keys())->mapWithKeys(fn ($record) => [$record->id => RecommendationReview::competencies($record)]);

        return $judgments->map(function ($j) use ($saved, $now) {
            $skills = $now[$j->recommendation_id] ?? $saved[$j->recommendation_id];

            return ['student' => 'S'.$j->student_id, 'program' => $j->program, 'similarity' => (float) $j->similarity_score,
                'distance_km' => $j->distance_km === null ? null : (float) $j->distance_km,
                'keyword_overlap' => $this->keywordOverlap($skills),
                'label' => $j->judgment === 'suitable' ? 1 : 0, 'synthetic' => false];
        })->values()->all();
    }

    public static function labelSource(): string
    {
        $source = config('matching.label_source');
        if (in_array($source, ['judgments', 'final_list'], true)) {
            return $source;
        }
        $ready = app(self::class)->judgmentProgress();

        return min($ready['suitable'], $ready['not_suitable']) >= self::MIN_PER_CLASS ? 'judgments' : 'final_list';
    }

    /** Real judgments the main or the rotation model can use, and how many of each are needed. */
    public function judgmentProgress(bool $rotation = false): array
    {
        $labels = array_column($this->realRows($rotation), 'label');

        return ['suitable' => count(array_filter($labels)), 'not_suitable' => count($labels) - count(array_filter($labels)), 'required' => self::MIN_PER_CLASS];
    }

    /** Of the usable real judgments, how many only kept the suggestion the page showed (results partly repeat it). */
    private function keptSuggestions(bool $rotation): int
    {
        return $this->realJudgments()->filter(fn ($j) => $j->judgment !== 'uncertain' && self::isRotation($j->program) === $rotation
            && str_starts_with((string) $j->reason, RecommendationReview::KEPT))->count();
    }

    /** Enough real judgments, and at least one made or set aside since the last training on judgments. */
    public function hasNewJudgments(bool $rotation = false): bool
    {
        $ready = $rotation ? $this->judgmentProgress(true) : null;
        if ($ready ? min($ready['suitable'], $ready['not_suitable']) < self::MIN_PER_CLASS : self::labelSource() !== 'judgments') {
            return false;
        }
        $last = DB::table('ranker_runs')->where('program_group', $rotation ? 'rotation' : 'main')->where('used_test_data', false)
            ->where('label_source', 'judgments')->where('result', '<>', 'failed')->max('started_at');

        return $last === null || DB::table('placement_judgments as j')->join('recommendations as r', 'r.id', '=', 'j.recommendation_id')
            ->join('student_enrollments as e', 'e.id', '=', 'r.student_enrollment_id')->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->join('programs as p', 'p.id', '=', 'pt.program_id')->whereIn('p.code', self::rotationPrograms(), not: ! $rotation)
            ->where(fn ($q) => $q->where('j.approved_at', '>=', $last)->orWhere('j.set_aside_at', '>=', $last))->exists();
    }

    /** What the real model is trained on now. */
    public function trainingRows(): array
    {
        return self::labelSource() === 'judgments' ? $this->realRows() : $this->placedRows();
    }

    /**
     * Training rows from the final placement list: for each real student with a placement, every company on the
     * student's newest recommendations, labelled 1 when the student was placed there and 0 when not. "0" means only
     * "not placed there"; it does not say the company was unsuitable. Rotation programs are left out, as in realRows.
     */
    public function placedRows(): array
    {
        $placed = ['approved', 'active', 'completed'];

        return DB::table('recommendations as r')->join('student_enrollments as e', 'e.id', '=', 'r.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 'pt.program_id')
            ->join('opportunities as o', 'o.id', '=', 'r.opportunity_id')
            ->where('e.is_synthetic', false)->whereNotIn('p.code', self::rotationPrograms())
            ->whereExists(fn ($q) => $q->selectRaw('1')->from('placements as a')->whereColumn('a.student_enrollment_id', 'e.id')->whereIn('a.status', $placed))
            ->whereRaw('r.id = (select max(r2.id) from recommendations r2 where r2.student_enrollment_id = r.student_enrollment_id and r2.opportunity_id = r.opportunity_id)')
            ->orderBy('r.id')
            ->select(['r.similarity_score', 'r.distance_km', 'r.snapshot', 'e.student_id', 'p.code as program'])
            ->selectRaw("exists (select 1 from placements pl where pl.student_enrollment_id = e.id and pl.host_establishment_id = o.host_establishment_id and pl.status in ('approved', 'active', 'completed')) as placed")
            ->get()->map(fn ($r) => ['student' => 'S'.$r->student_id, 'program' => $r->program, 'similarity' => (float) $r->similarity_score,
                'distance_km' => $r->distance_km === null ? null : (float) $r->distance_km,
                'keyword_overlap' => $this->keywordOverlap((json_decode((string) $r->snapshot, true) ?: [])['competencies'] ?? []),
                'label' => (int) $r->placed, 'synthetic' => false])->all();
    }

    /**
     * Rotation programs (config internmatch.rotation.programs, BSCRIM) are placed by the weekly station rotation, not
     * by ranking. Their labels never train the main model (including them shifted the shared cut-off and lowered BSA
     * F1); real judgments on them train their own model, see realRows(true).
     */
    public static function rotationPrograms(): array
    {
        return array_map('strtoupper', config('internmatch.rotation.programs', []));
    }

    public static function isRotation(string $program): bool
    {
        return in_array(strtoupper($program), self::rotationPrograms(), true);
    }

    /** Share of the opportunity's required competencies that the student lists (spec §9 baseline). */
    private function keywordOverlap(array $competencies): ?float
    {
        if ($competencies === []) {
            return null;
        }

        return round(collect($competencies)->filter(fn ($c) => $c['listed'] ?? ($c['level'] ?? null) !== null)->count() / count($competencies), 4);
    }

    /**
     * Test data: every labelled synthetic coordinator label (records with no label are skipped). The features are
     * computed the way live ranking computes them, so a model learns on the same scale it ranks with:
     * similarity is the cosine of the stored E5 embeddings of the student and the opportunity, distance is the
     * straight-line distance between the student's profile and the host, and keyword overlap is the share of
     * the opportunity's competencies the student lists. A pair refused only because of an expired agreement, no
     * free slot or another program says nothing about fit (those are filtered before ranking), so it is left out;
     * only the newest label of a student and opportunity counts, so no pair is used twice. The source file's own skill_match_score and
     * distance_km are a different measure and are not used. Labels whose opportunity was not imported, or whose
     * student or opportunity has no current embedding, cannot be scored and are skipped (see testDataCoverage).
     * The research export can pass $perProgram to take at most that many per program, balanced by class.
     */
    public function testRows(?int $perProgram = null): array
    {
        return $this->scoredTestLabels($perProgram)['rows'];
    }

    /** How many labelled synthetic records could be scored for training, and how many were skipped. */
    public function testDataCoverage(): array
    {
        $scored = $this->scoredTestLabels(null);

        return ['labelled' => $scored['labelled'], 'used' => count($scored['rows']), 'skipped' => $scored['labelled'] - count($scored['rows'])];
    }

    private function scoredTestLabels(?int $perProgram): array
    {
        $labels = DB::table('coordinator_labels as l')->join('programs as p', 'p.id', '=', 'l.program_id')
            ->where('l.is_synthetic', true)->whereNotNull('l.suitable')->whereNotIn('p.code', self::rotationPrograms())->orderBy('l.id')
            ->get(['l.id', 'l.student_id', 'l.opportunity_id', 'l.suitable', 'l.program_match', 'l.has_slot', 'l.moa_valid', 'p.code as program']);
        $labelled = $labels->count();
        $labels = $labels->filter(fn ($l) => $l->program_match && $l->has_slot && $l->moa_valid)
            ->keyBy(fn ($l) => $l->student_id.':'.($l->opportunity_id ?? 'none'.$l->id))->sortBy('id')->values();
        $embeddings = app(SemanticEmbeddings::class);
        $students = Student::with('user.profile')->findMany($labels->pluck('student_id')->unique())->keyBy('id');
        $opportunities = Opportunity::with(['hostEstablishment', 'competencies'])
            ->findMany($labels->pluck('opportunity_id')->filter()->unique())->keyBy('id');
        $vector = function (Student|Opportunity $owner) use ($embeddings): ?array {
            $cached = $embeddings->cached($owner);

            return $cached ? json_decode($cached->vector, true, flags: JSON_THROW_ON_ERROR) : null;
        };
        $studentVectors = $students->map($vector);
        $opportunityVectors = $opportunities->map($vector);
        $levels = $students->map(fn (Student $s) => $s->skillLevels());

        $rows = $labels->map(function ($l) use ($students, $opportunities, $studentVectors, $opportunityVectors, $levels) {
            $student = $students->get($l->student_id);
            $opportunity = $l->opportunity_id ? $opportunities->get($l->opportunity_id) : null;
            $left = $studentVectors->get($l->student_id);
            $right = $opportunity ? $opportunityVectors->get($opportunity->id) : null;
            if (! $student || ! $opportunity || ! $left || ! $right) {
                return null;
            }

            return ['id' => $l->id, 'student' => 'T'.$l->student_id, 'program' => $l->program, 'similarity' => self::cosine($left, $right),
                'distance_km' => GenerateRecommendations::distance($student->user?->profile, $opportunity->hostEstablishment),
                'keyword_overlap' => GenerateRecommendations::skillOverlap($levels->get($student->id), $opportunity),
                'label' => $l->suitable ? 1 : 0, 'synthetic' => true];
        })->filter()->values();
        if ($perProgram !== null) { // capped after scoring, so the cap counts only usable rows
            $rows = self::balancedPerProgram($rows, $perProgram, fn ($row) => $row['label'] === 1, 'program');
        }

        return ['labelled' => $labelled, 'rows' => $rows->map(fn ($row) => Arr::except($row, 'id'))->values()->all()];
    }

    /** Cosine similarity, computed exactly as the AI service does (ai-service/similarity.py). */
    public static function cosine(array $left, array $right): float
    {
        $dot = $a = $b = 0.0;
        foreach ($left as $i => $x) {
            $y = (float) $right[$i];
            $dot += $x * $y;
            $a += $x * $x;
            $b += $y * $y;
        }

        return max(-1.0, min(1.0, $dot / (sqrt($a) * sqrt($b))));
    }

    /** At most $perProgram per program, split evenly by class (lowest IDs first), topped up from the other class. */
    public static function balancedPerProgram(Collection $rows, int $perProgram, \Closure $isSuitable, string $programKey): Collection
    {
        return $rows->groupBy($programKey)->flatMap(function (Collection $group) use ($perProgram, $isSuitable) {
            [$suitable, $unsuitable] = $group->partition($isSuitable);
            $take = min($suitable->count(), max(intdiv($perProgram, 2), $perProgram - $unsuitable->count()));

            return $suitable->take($take)->concat($unsuitable->take(min($unsuitable->count(), $perProgram - $take)));
        })->sortBy('id')->values();
    }

    public static function testModeAllowed(): bool
    {
        return (bool) config('matching.allow_test_model');
    }

    /**
     * Check the rule, train and evaluate in the AI service, install only if it passes, and record the run.
     * Returns the ranker_runs row.
     */
    public function run(?User $actor, string $source, bool $useTestData = false, bool $rotation = false): object
    {
        abort_if($rotation && $useTestData, 422, 'The rotation model learns from real judgments only.');
        abort_if($useTestData && ! self::testModeAllowed(), 422, 'Test data can be used only when learning from test data is switched on.');
        $lock = Cache::lock('recommendation-learning', 300);
        abort_unless($lock->get(), 409, 'An update is already running. Try again in a few minutes.');
        try {
            $started = now();
            $uncertain = $this->realJudgments()->filter(fn ($j) => $j->judgment === 'uncertain' && self::isRotation($j->program) === $rotation)->count();
            $rows = $useTestData ? $this->testRows() : ($rotation ? $this->realRows(true) : $this->trainingRows());
            $labels = $useTestData || $rotation ? 'judgments' : self::labelSource();
            $used = ['suitable' => collect($rows)->where('label', 1)->count(), 'not_suitable' => collect($rows)->where('label', 0)->count()];
            $base = ['user_id' => $actor?->id, 'source' => $source, 'used_test_data' => $useTestData, 'label_source' => $labels, 'program_group' => $rotation ? 'rotation' : 'main',
                'suitable' => $used['suitable'], 'not_suitable' => $used['not_suitable'],
                'uncertain' => $useTestData || $labels === 'final_list' ? 0 : $uncertain,
                'students' => collect($rows)->pluck('student')->unique()->count(), 'started_at' => $started];

            if ($used['suitable'] < self::MIN_PER_CLASS || $used['not_suitable'] < self::MIN_PER_CLASS) {
                return $this->record($actor, $base + ['result' => 'not_enough_data',
                    'reason' => 'Needs at least '.self::MIN_PER_CLASS.' suitable and '.self::MIN_PER_CLASS.' not-suitable '.($labels === 'final_list' ? 'matches (placed and not placed).' : 'judgments.'),
                    'fallback' => $this->fallbackEvaluation($rows)]);
            }
            try {
                $report = Http::connectTimeout(3)->timeout(120)->post(rtrim(config('matching.url'), '/').'/ml/train', [
                    'rows' => $rows, 'min_per_class' => self::MIN_PER_CLASS, 'label_source' => $labels, 'group' => $rotation ? 'rotation' : 'main',
                ])->throw()->json();
            } catch (ConnectionException|RequestException $error) {
                return $this->record($actor, $base + ['result' => 'failed', 'reason' => 'The recommendation service could not complete the update: '.$error->getMessage()]);
            }

            return $this->record($actor, $base + [
                'result' => in_array($report['result'] ?? null, ['updated', 'not_enough_data', 'not_reliable'], true) ? $report['result'] : 'failed',
                'reason' => $report['reason'] ?? null, 'metrics' => $report['metrics'] ?? null, 'fallback' => $report['fallback'] ?? null,
                'model_trained_at' => isset($report['model']['trained_at']) ? Carbon::parse($report['model']['trained_at']) : null,
                'model_sha256' => $report['model']['model_sha256'] ?? null,
            ]);
        } finally {
            $lock->release();
        }
    }

    private function record(?User $actor, array $row): object
    {
        $row = $row + ['metrics' => null, 'fallback' => null, 'reason' => null];
        $row['metrics'] = $row['metrics'] === null ? null : json_encode($row['metrics']);
        $row['fallback'] = $row['fallback'] === null ? null : json_encode($row['fallback']);
        $id = DB::table('ranker_runs')->insertGetId($row + ['finished_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
        if ($actor) {
            Audit::record($actor, 'recommendations.learning_run', $actor, ['run_id' => $id, 'result' => $row['result'], 'used_test_data' => $row['used_test_data']]);
        }

        return DB::table('ranker_runs')->find($id);
    }

    /**
     * Fallback evaluation (spec §9): Precision@3, Recall@3 and NDCG@3 per student with both a suitable and a
     * not-suitable label, averaged; current ranking (similarity, then distance) versus keyword overlap and
     * distance only. Null when no student qualifies yet.
     */
    public function fallbackEvaluation(array $rows): ?array
    {
        $eligible = collect($rows)->groupBy('student')->filter(fn ($g) => $g->contains('label', 1) && $g->contains('label', 0));
        if ($eligible->isEmpty()) {
            return null;
        }
        $far = PHP_FLOAT_MAX;
        $orders = [
            'similarity' => fn ($g) => $g->sort(fn ($a, $b) => [$b['similarity'], $a['distance_km'] ?? $far] <=> [$a['similarity'], $b['distance_km'] ?? $far]),
            'keyword_overlap' => fn ($g) => $g->sortByDesc(fn ($r) => $r['keyword_overlap'] ?? 0.0),
            'distance_only' => fn ($g) => $g->sortBy(fn ($r) => $r['distance_km'] ?? $far),
        ];
        $result = ['students' => $eligible->count()];
        foreach ($orders as $name => $order) {
            $values = $eligible->map(fn ($g) => $this->rankingMetrics($order($g)->pluck('label')->values()->all()));
            $result[$name] = ['precision_at_3' => $values->avg(0), 'recall_at_3' => $values->avg(1), 'ndcg_at_3' => $values->avg(2)];
        }

        return $result;
    }

    private function rankingMetrics(array $labels, int $k = 3): array
    {
        $top = array_slice($labels, 0, $k);
        $relevant = array_sum($labels);
        $dcg = $idcg = 0.0;
        foreach ($top as $i => $rel) {
            $dcg += $rel / log($i + 2, 2);
        }
        $ideal = $labels;
        rsort($ideal);
        foreach (array_slice($ideal, 0, $k) as $i => $rel) {
            $idcg += $rel / log($i + 2, 2);
        }

        return [array_sum($top) / min($k, count($labels)), $relevant ? array_sum($top) / $relevant : 0.0, $idcg ? $dcg / $idcg : 0.0];
    }

    /** What the AI service reports about the installed ranker: the real one, with Test data shown the test one, or the rotation one. */
    public function status(bool $testView = false, bool $rotation = false): array
    {
        if (config('matching.reranker') !== 'auto') {
            return ['active' => false, 'test_model' => false, 'reason' => 'Supervised reranking is switched off (MATCHING_RERANKER=off).', 'card' => null, 'curve' => null];
        }
        try {
            $status = Http::connectTimeout(2)->timeout(4)->get(rtrim(config('matching.url'), '/').'/recommendations/ml/status')->throw()->json();
        } catch (ConnectionException|RequestException) {
            return ['active' => false, 'test_model' => false, 'reason' => 'The recommendation service did not report its status.', 'card' => null, 'curve' => null, 'unreachable' => true];
        }

        if ($rotation) {
            $status = $status['rotation'] ?? [];
        } elseif ($testView && ($status['test']['active'] ?? false)) { // the test model has its own place beside the real one
            $status = $status['test'];
        }

        return ['active' => (bool) ($status['active'] ?? false), 'test_model' => (bool) ($status['card']['synthetic'] ?? false),
            'reason' => $status['reason'] ?? null, 'card' => $status['card'] ?? null, 'curve' => $status['curve'] ?? null, 'inputs' => $status['inputs'] ?? []];
    }

    /**
     * The "AI Matching Model" page: the model that orders the students the viewer is looking at. A model trained on
     * test labels is shown only in Test data; in Real data the page then says that similarity orders the list.
     * Precision, recall and F1 are the leave-one-student-out results stored when the model was trained. The counts
     * are the labels training uses (station rotation programs are recorded but left out, see rotationPrograms).
     * With $program (a coordinator's own), every number and the curve are of that program only.
     */
    public function modelPage(bool $testView, ?string $program = null): array
    {
        $rotation = $program !== null && self::isRotation($program);

        return $this->currentModel($testView, $program) + ['looks_at' => [], 'history' => $this->history($testView, $program, $rotation),
            'suggestions' => $this->suggestionSummary($testView, $program)];
    }

    private function currentModel(bool $testView, ?string $program): array
    {
        if ($program !== null && self::isRotation($program)) {
            return $this->rotationPage($testView, $program);
        }
        $status = $this->status($testView);
        $card = $status['card'];
        if ($status['active'] && $card && (! $status['test_model'] || $testView)) {
            $practice = $status['test_model'];
            $source = $card['label_source'] ?? 'judgments';
            [$points, $curve, $looksAt] = Cache::remember('matching-model-page:'.md5(json_encode([$card['trained_at'] ?? null, $practice, $source, $program, $status['curve'], $status['inputs']])), 600, function () use ($practice, $source, $program, $status) {
                $rows = self::ofProgram(match (true) {
                    $practice => $this->testRows(), $source === 'final_list' => $this->placedRows(), default => $this->realRows(),
                }, $program);

                return [$this->points($rows), $program === null ? $status['curve'] : self::programCurve($status['curve'], $status['inputs'], $rows), self::looksAt($status['inputs'], $rows)];
            });
            $scored = $program === null || isset($card['metrics']['model']['by_program'][$program]);
            $placed = count(array_filter(array_column($points, 'suitable')));

            return ['program' => $program, 'active' => $scored, 'practice' => $practice, 'label_source' => $source, 'trained_at' => $card['trained_at'] ?? null, 'reason' => $scored ? null : 'no_results',
                'suitable' => $program === null ? (int) ($card['counts']['suitable'] ?? 0) : $placed,
                'not_suitable' => $program === null ? (int) ($card['counts']['not_suitable'] ?? 0) : count($points) - $placed,
                'required' => self::MIN_PER_CLASS, 'not_counted' => 0,
                ...$this->results($card['metrics'] ?? null, $program), 'curve' => $scored ? $curve : null, 'points' => $points, 'looks_at' => $scored ? $looksAt : [],
                'judgments' => $practice ? null : $this->judgmentProgress() + ['kept' => $this->keptSuggestions(false)]];
        }
        $source = self::labelSource();
        $rows = collect($this->trainingRows());
        $suitable = $rows->where('label', 1)->count();
        $notSuitable = $rows->where('label', 0)->count();
        $shown = collect(self::ofProgram($rows->all(), $program)); // the 30 and 30 rule counts all programs together
        // Trained on enough real judgments, but not better than similarity alone: say so, with the results it had.
        $last = DB::table('ranker_runs')->where('program_group', 'main')->where('used_test_data', false)->where('label_source', $source)->orderByDesc('id')->first();
        $refused = $last?->result === 'not_reliable' ? $last : null;

        return ['program' => $program, 'active' => false, 'practice' => false, 'label_source' => $source, 'trained_at' => null,
            'reason' => match (true) {
                (bool) ($status['unreachable'] ?? false) => 'service_unavailable',
                $suitable < self::MIN_PER_CLASS || $notSuitable < self::MIN_PER_CLASS => 'not_enough_judgments',
                $refused !== null => 'not_better',
                default => 'not_trained',
            },
            'suitable' => $shown->where('label', 1)->count(), 'not_suitable' => $shown->where('label', 0)->count(), 'required' => self::MIN_PER_CLASS,
            'not_counted' => $source === 'final_list' ? 0 : $this->realJudgments()->whereIn('judgment', ['suitable', 'unsuitable'])->count() - $rows->count(),
            ...$this->results($refused ? json_decode((string) $refused->metrics, true) : null, $program),
            'curve' => null, 'points' => [], 'judgments' => $this->judgmentProgress() + ['kept' => $this->keptSuggestions(false)]];
    }

    /**
     * The page of a station rotation program (BSCRIM): its own model once that is installed, and until then how many
     * judgments it still needs. The rotation numbers are always sent, because the rotation keeps placing the students.
     */
    private function rotationPage(bool $testView, string $program): array
    {
        $progress = $testView ? null : $this->judgmentProgress(true) + ['kept' => $this->keptSuggestions(true)];
        $page = ['program' => $program, 'active' => false, 'practice' => $testView, 'label_source' => 'judgments', 'trained_at' => null, 'reason' => 'rotation', 'learning' => null,
            'suitable' => $progress['suitable'] ?? 0, 'not_suitable' => $progress['not_suitable'] ?? 0, 'required' => self::MIN_PER_CLASS, 'not_counted' => 0, ...$this->results(null),
            'curve' => null, 'points' => [], 'judgments' => $progress, 'rotation' => $this->rotationSummary($program, $testView)];
        if ($testView) { // this model never learns from test data
            return $page;
        }
        $status = $this->status(rotation: true);
        $card = $status['card'];
        if ($status['active'] && $card && ! $status['test_model'] && isset($card['metrics']['model']['by_program'][$program])) {
            $rows = self::ofProgram($this->realRows(true), $program);

            return [...$page, 'active' => true, 'reason' => null, 'trained_at' => $card['trained_at'] ?? null, ...$this->results($card['metrics'], $program),
                'curve' => self::programCurve($status['curve'], $status['inputs'], $rows), 'points' => $this->points($rows), 'looks_at' => self::looksAt($status['inputs'], $rows)];
        }
        $last = DB::table('ranker_runs')->where('program_group', 'rotation')->orderByDesc('id')->value('result');

        return [...$page, 'learning' => match (true) {
            min($progress['suitable'], $progress['not_suitable']) < self::MIN_PER_CLASS => 'not_enough_judgments',
            $last === 'not_reliable' => 'not_better',
            default => 'not_trained',
        }];
    }

    /** Placed by station rotation: how many students, stations, stations per student, and students at each station. */
    private function rotationSummary(string $program, bool $test): array
    {
        $rows = DB::table('placements as a')->join('student_enrollments as e', 'e.id', '=', 'a.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 'pt.program_id')
            ->where('p.code', $program)->where('e.is_synthetic', $test)->whereIn('a.status', ['approved', 'active', 'completed']);
        $each = (clone $rows)->groupBy('a.student_enrollment_id')->selectRaw('count(distinct a.host_establishment_id) as n')->pluck('n');

        return ['students' => $each->count(), 'stations' => (clone $rows)->distinct()->count('a.host_establishment_id'),
            'least' => (int) ($each->min() ?? 0), 'most' => (int) ($each->max() ?? 0),
            'by_station' => (clone $rows)->join('host_establishments as h', 'h.id', '=', 'a.host_establishment_id')->groupBy('h.id', 'h.name')
                ->selectRaw('h.name, count(distinct a.student_enrollment_id) as students')->orderByDesc('students')->orderBy('h.name')->get()
                ->map(fn ($row) => ['name' => $row->name, 'students' => (int) $row->students])->all()];
    }

    /**
     * The installed model's curve for the average match of these rows. The service sends the curve for the average of
     * all programs and how much each input counts; the difference of the averages moves the curve left or right.
     */
    private static function programCurve(?array $curve, array $inputs, array $rows): ?array
    {
        if (! $curve || ! $rows) {
            return $curve;
        }
        foreach ($inputs as $input) {
            $feature = $input['feature'];
            if ($feature === 'similarity_score') {
                continue;
            }
            $average = array_sum(array_map(fn ($row) => str_starts_with($feature, 'program=')
                ? (float) ('program='.$row['program'] === $feature) : (float) ($row[$feature] ?? $input['fill']), $rows)) / count($rows);
            $curve['intercept'] += $input['weight'] * ($average - $input['mean']);
        }

        return $curve;
    }

    /**
     * What tells one company from another for the model: each input's weight times how much it varies in these rows,
     * so inputs on different scales can be compared. "known" is how many rows have the value at all. The program
     * itself is left out, because it is the same for every company of a student.
     */
    private static function looksAt(array $inputs, array $rows): array
    {
        if (! $rows) {
            return [];
        }

        return collect($inputs)->reject(fn ($input) => str_starts_with($input['feature'], 'program='))->map(function ($input) use ($rows) {
            $values = array_column($rows, $input['feature'] === 'similarity_score' ? 'similarity' : $input['feature']);
            $filled = array_map(fn ($value) => (float) ($value ?? $input['fill']), $values);
            $mean = array_sum($filled) / count($filled);
            $spread = sqrt(array_sum(array_map(fn ($value) => ($value - $mean) ** 2, $filled)) / count($filled));

            return ['feature' => $input['feature'], 'influence' => round($input['weight'] * $spread, 4),
                'known' => count(array_filter($values, fn ($value) => $value !== null)), 'of' => count($values)];
        })->sortByDesc(fn ($input) => abs($input['influence']))->values()->all();
    }

    /** The newest trainings, with the scores of this program only. Real and test trainings are never listed together. */
    private function history(bool $testView, ?string $program, bool $rotation): array
    {
        return DB::table('ranker_runs')->where('program_group', $rotation ? 'rotation' : 'main')->where('used_test_data', $testView)
            ->orderByDesc('id')->limit(12)->get(['started_at', 'result', 'label_source', 'metrics'])
            ->map(function ($run) use ($program) {
                $metrics = json_decode((string) $run->metrics, true)['model'] ?? null;
                $scores = $program === null ? ($metrics['overall'] ?? null) : ($metrics['by_program'][$program] ?? null);

                return $metrics && ! $scores ? null : ['at' => Carbon::parse($run->started_at)->toIso8601String(), 'result' => $run->result,
                    'label_source' => $run->label_source, 'metrics' => $this->headline($scores)];
            })->filter()->values()->all();
    }

    /** The companies now most often in the first 3 of the students' newest lists, and how many lists the AI ordered. */
    private function suggestionSummary(bool $testView, ?string $program): array
    {
        $newest = DB::table('recommendation_generations')->groupBy('student_enrollment_id')->selectRaw('max(id) as id');
        $lists = DB::table('recommendations as r')->join('recommendation_generations as g', fn ($on) => $on->on('g.generation_id', '=', 'r.generation_id')->on('g.student_enrollment_id', '=', 'r.student_enrollment_id'))
            ->joinSub($newest, 'n', 'n.id', '=', 'g.id')->join('student_enrollments as e', 'e.id', '=', 'r.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')->join('programs as p', 'p.id', '=', 'pt.program_id')
            ->where('e.is_synthetic', $testView)->when($program, fn ($q) => $q->where('p.code', $program));
        $all = (clone $lists)->selectRaw("count(distinct e.id) as students, count(distinct case when r.ranking_method like '%logistic_regression%' then e.id end) as by_ai, max(r.generated_at) as made_at")->first();

        return ['students' => (int) $all->students, 'by_ai' => (int) $all->by_ai, 'made_at' => $all->made_at ? Carbon::parse($all->made_at)->toIso8601String() : null,
            'companies' => (clone $lists)->join('opportunities as o', 'o.id', '=', 'r.opportunity_id')->join('host_establishments as h', 'h.id', '=', 'o.host_establishment_id')
                ->where('r.rank', '<=', 3)->where('h.in_campus', false)->groupBy('h.id', 'h.name')->selectRaw('h.name, count(distinct e.id) as students')
                ->orderByDesc('students')->orderBy('h.name')->limit(6)->get()->map(fn ($row) => ['name' => $row->name, 'students' => (int) $row->students])->all()];
    }

    private static function ofProgram(array $rows, ?string $program): array
    {
        return $program === null ? $rows : array_values(array_filter($rows, fn ($row) => $row['program'] === $program));
    }

    /** The scores (of one program, or of all), the same for each program shown, and similarity alone to compare with. */
    private function results(?array $metrics, ?string $program = null): array
    {
        $pick = fn (string $model) => $program === null ? ($metrics[$model]['overall'] ?? null) : ($metrics[$model]['by_program'][$program] ?? null);

        return ['metrics' => $this->headline($pick('model')),
            'by_program' => collect($metrics['model']['by_program'] ?? [])->when($program !== null, fn ($all) => $all->only([$program]))->map(fn ($scores, $code) => ['program' => $code, 'matches' => (int) ($scores['n'] ?? 0)] + $this->headline($scores))->values()->all(),
            'similarity_only' => $this->headline($pick('similarity_only'))];
    }

    private function headline(?array $scores): ?array
    {
        if (! $scores) {
            return null;
        }
        // Models trained before the top 3 was measured do not have it.
        $top = isset($scores['top3'], $scores['top3_guess'], $scores['top3_students'])
            ? ['top3' => round((float) $scores['top3'], 4), 'top3_guess' => round((float) $scores['top3_guess'], 4), 'top3_students' => (int) $scores['top3_students']] : [];

        return ['precision' => round((float) $scores['precision'], 4), 'recall' => round((float) $scores['recall'], 4), 'f1' => round((float) $scores['f1'], 4)] + $top
            + (isset($scores['accuracy'], $scores['n']) ? ['accuracy' => round((float) $scores['accuracy'], 4), 'checked' => (int) $scores['n'], 'outcomes' => self::outcomes($scores)] : []);
    }

    /**
     * The four counts behind the stored scores: right picks, wrong picks, missed, and rightly left out. They follow
     * exactly from n, accuracy, precision and recall; null when the scores do not fix them (nothing picked rightly).
     */
    private static function outcomes(array $scores): ?array
    {
        [$n, $precision, $recall] = [(int) $scores['n'], (float) $scores['precision'], (float) $scores['recall']];
        $errors = $n * (1 - (float) $scores['accuracy']);
        if ($precision <= 0 || $recall <= 0 || $errors < 0.5) {
            return null;
        }
        $suitable = $errors / (1 - 2 * $recall + $recall / $precision);
        $counts = ['right' => $recall * $suitable, 'wrong' => $recall * $suitable * (1 / $precision - 1), 'missed' => (1 - $recall) * $suitable];
        $counts['left_out'] = $n - array_sum($counts);
        foreach ($counts as $count) {
            if ($count < -0.01 || abs($count - round($count)) > 0.01) {
                return null;
            }
        }

        return array_map(fn ($count) => (int) round($count), $counts);
    }

    /** One dot per judged match: its similarity score and the coordinator's decision. No names or IDs. */
    private function points(array $rows): array
    {
        return collect($rows)->map(fn ($row) => ['similarity' => round($row['similarity'], 3), 'suitable' => $row['label'] === 1])->sortBy('similarity')->values()->all();
    }
}
