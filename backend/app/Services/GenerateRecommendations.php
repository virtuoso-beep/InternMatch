<?php

namespace App\Services;

use App\Models\Competency;
use App\Models\HostEstablishment;
use App\Models\Opportunity;
use App\Models\Recommendation;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PortalNotification;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\RequestException;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class GenerateRecommendations
{
    public function __construct(private SemanticEmbeddings $embeddings, private OpportunityEligibility $eligibility) {}

    public function generate(User $actor, StudentEnrollment $enrollment): array
    {
        $studentVector = $this->embeddings->cached($enrollment->student);
        abort_unless($studentVector, 409, 'Competency embeddings are not ready. Save your competencies and retry after processing.');
        $candidates = Opportunity::where('academic_term_id', $enrollment->programTerm->academic_term_id)
            ->where('status', 'published')->whereHas('programs', fn ($q) => $q->whereKey($enrollment->programTerm->program_id))->get();
        $vectors = [];
        $sources = [];
        $profile = $enrollment->student->user?->profile;
        $listed = $enrollment->student->skillLevels();
        foreach ($candidates as $opportunity) {
            $facts = $this->eligibility->inspect($enrollment, $opportunity);
            if (! $facts) {
                continue;
            }
            $cached = $this->embeddings->cached($opportunity);
            abort_unless($cached, 409, 'Eligible opportunity embeddings are still processing. Please retry shortly.');
            // Only eligible opportunities reach ranking (spec §6). The ranker's features are similarity, distance,
            // skill overlap and program (spec §9); agreement and capacity are hard constraints, not ranking signals.
            $vectors[] = ['id' => $opportunity->id, 'vector' => json_decode($cached->vector, true, flags: JSON_THROW_ON_ERROR),
                'distance_km' => self::distance($profile, $opportunity->hostEstablishment),
                'keyword_overlap' => self::skillOverlap($listed, $opportunity)];
            $sources[$opportunity->id] = $cached;
        }
        abort_if(count($vectors) > 1000, 422, 'This cohort exceeds the configured matching batch limit.');
        $isTest = (bool) ($enrollment->is_synthetic || $enrollment->student->user?->is_synthetic);
        [$scores, $mlScores, $method, $ranker] = $vectors === []
            ? [[], [], 'cosine_then_distance', null]
            : $this->rank(json_decode($studentVector->vector, true, flags: JSON_THROW_ON_ERROR), $vectors, $sources, $enrollment->programTerm->program->code, $isTest);

        // Past internship results at each company (the coordinator's first factor) are blended into the order.
        $hostOf = $candidates->pluck('host_establishment_id', 'id')->all();
        $past = PastResults::forHosts(array_values(array_unique(array_intersect_key($hostOf, $scores))),
            $isTest, $enrollment->id);
        $pastByOpportunity = [];
        foreach (array_keys($scores) as $id) {
            $pastByOpportunity[$id] = $past[$hostOf[$id] ?? 0]['ratio'] ?? null;
        }
        $rankScores = PastResults::blend($method === 'logistic_regression' ? $mlScores : $scores, $pastByOpportunity);
        $usesPast = array_filter($pastByOpportunity, fn ($v) => $v !== null) !== [];

        return DB::transaction(function () use ($actor, $enrollment, $studentVector, $scores, $sources, $mlScores, $method, $ranker, $past, $rankScores, $usesPast) {
            $enrollment = StudentEnrollment::whereKey($enrollment->id)->lockForUpdate()->firstOrFail();
            abort_unless($this->embeddings->key($enrollment->student)['source_text_hash'] === $studentVector->source_text_hash, 409, 'Competencies changed during matching. Retry after processing.');
            $profile = $enrollment->student->user?->profile;
            $levels = $enrollment->student->skillLevels();
            $rows = [];
            foreach ($scores as $id => $score) {
                $opportunity = Opportunity::findOrFail($id);
                $facts = $this->eligibility->inspect($enrollment, $opportunity);
                if (! $facts) {
                    continue;
                }
                abort_unless($this->embeddings->key($opportunity)['source_text_hash'] === $sources[$id]->source_text_hash, 409, 'Opportunity changed during matching. Please retry.');
                $host = $opportunity->hostEstablishment;
                $skills = $opportunity->competencies->map(fn ($skill) => [
                    'name' => $skill->name,
                    // Imported records list skills without a level, so having the skill is kept apart from its level.
                    'listed' => $levels->has(Competency::nameKey($skill->name)),
                    'level' => ($level = $levels->get(Competency::nameKey($skill->name))) !== null ? (int) $level : null,
                    'minimum_level' => (int) $skill->pivot->minimum_level,
                ])->values()->all();
                $distance = self::distance($profile, $host);
                $rows[] = ['opportunity_id' => $id, 'similarity_score' => $score, 'distance_km' => $distance,
                    'capacity_at_time' => $facts['capacity_remaining'], 'moa_status_at_time' => $facts['moa_status'],
                    'snapshot' => $facts + ['opportunity_title' => $opportunity->title, 'host_name' => $host->name,
                        'host_id' => $host->id, 'city' => $host->city, 'description' => $opportunity->description, 'tasks' => $opportunity->tasks, 'qualifications' => $opportunity->qualifications,
                        'competencies' => $skills,
                        'model_name' => config('matching.model'), 'model_version' => config('matching.revision'),
                        'student_source_hash' => $studentVector->source_text_hash, 'opportunity_source_hash' => $sources[$id]->source_text_hash,
                        'distance_kind' => 'straight_line', 'ranking_method' => $method,
                        'criteria' => self::criteria($method, (bool) ($ranker['synthetic'] ?? false), $usesPast, $ranker['label_source'] ?? null),
                        'past_results' => isset($past[$host->id]) ? ['rating' => $past[$host->id]['rating'], 'count' => $past[$host->id]['count']] : null,
                        'rank_score' => $rankScores[$id] ?? null]
                        + ($method === 'logistic_regression' ? ['suitability_probability' => round($mlScores[$id], 4), 'ranker' => $ranker] : [])];
            }
            usort($rows, fn ($a, $b) => ($rankScores[$b['opportunity_id']] <=> $rankScores[$a['opportunity_id']])
                ?: ($b['similarity_score'] <=> $a['similarity_score']) ?: (($a['distance_km'] ?? INF) <=> ($b['distance_km'] ?? INF)) ?: ($a['opportunity_id'] <=> $b['opportunity_id']));
            $generation = (string) Str::uuid();
            DB::table('recommendation_generations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $enrollment->id, 'created_by' => $actor->id, 'generated_at' => now()]);
            $saved = [];
            foreach ($rows as $index => $row) {
                $saved[] = Recommendation::create($row + ['generation_id' => $generation, 'student_enrollment_id' => $enrollment->id,
                    'rank' => $index + 1, 'ranking_method' => $method, 'generated_at' => now()]);
            }
            Audit::record($actor, 'recommendations.generated', $enrollment, ['generation_id' => $generation, 'count' => count($saved), 'ranking_method' => $method], $enrollment->programTerm->program_id);
            if ($saved !== []) {
                $enrollment->student->user->notify(new PortalNotification('Recommendations available', count($saved).' eligible internship recommendations are ready for review.'));
            }

            return $saved;
        });
    }

    /**
     * Rank eligible candidates. With the reranker on 'auto', the AI service's /recommendations/ml decides:
     * it returns Logistic Regression order only when a validated model is installed, otherwise cosine order.
     * If that endpoint cannot be reached, plain /recommendations (cosine) is used.
     *
     * @return array{0: array<int, float>, 1: array<int, float>, 2: string, 3: array<string, mixed>|null}
     */
    private function rank(array $studentVector, array $vectors, array $sources, string $program, bool $isTest): array
    {
        $base = rtrim(config('matching.url'), '/');
        if (config('matching.reranker') === 'auto') {
            try {
                $response = Http::connectTimeout(2)->timeout(7)->post($base.'/recommendations/ml', [
                    'student_vector' => $studentVector, 'program' => $program, 'allow_test_model' => $isTest, 'candidates' => $vectors,
                ])->throw()->json();

                return $this->readRanking($response, $sources, count($vectors), $isTest);
            } catch (ConnectionException|RequestException $error) {
                Log::warning('matching.reranker_unavailable', ['message' => $error->getMessage()]);
            }
        }
        try {
            $response = Http::connectTimeout(2)->timeout(7)->post($base.'/recommendations', [
                'student_vector' => $studentVector,
                'candidates' => array_map(fn (array $candidate) => ['id' => $candidate['id'], 'vector' => $candidate['vector']], $vectors),
            ])->throw()->json();
        } catch (ConnectionException|RequestException $error) {
            Log::warning('matching.unavailable', ['message' => $error->getMessage()]);
            abort(503, 'The recommendation service is not available right now. The saved recommendations were not changed. Try again in a few minutes.');
        }

        return $this->readRanking($response, $sources, count($vectors), $isTest);
    }

    private function readRanking(?array $response, array $sources, int $expected, bool $isTest): array
    {
        abort_unless(($response['model_name'] ?? null) === config('matching.model') && ($response['model_version'] ?? null) === config('matching.revision'), 503, 'AI model version mismatch.');
        // A model built from test labels may order test students only; a real student keeps similarity order.
        $supervised = ($response['ranking_method'] ?? null) === 'logistic_regression' && ($isTest || ! ($response['ranker']['synthetic'] ?? false));
        $scores = [];
        $mlScores = [];
        foreach ($response['data'] ?? [] as $item) {
            $id = $item['id'] ?? null;
            $score = $item['similarity_score'] ?? null;
            abort_unless(isset($sources[$id]) && ! isset($scores[$id]) && is_numeric($score) && is_finite((float) $score) && $score >= -1 && $score <= 1, 503, 'Invalid AI ranking response.');
            $scores[$id] = (float) $score;
            if ($supervised) {
                $probability = $item['ml_score'] ?? null;
                abort_unless(is_numeric($probability) && $probability >= 0 && $probability <= 1, 503, 'Invalid AI ranking response.');
                $mlScores[$id] = (float) $probability;
            }
        }
        abort_unless(count($scores) === $expected, 503, 'Incomplete AI ranking response.');

        return [$scores, $mlScores, $supervised ? 'logistic_regression' : 'cosine_then_distance', $supervised ? ($response['ranker'] ?? null) : null];
    }

    /**
     * Share of the opportunity's skills that the student lists, or null when it names none. A listed skill counts even
     * without a level: older practice students have no levels; real ones always do. Also used to build training rows.
     */
    public static function skillOverlap(Collection $listed, Opportunity $opportunity): ?float
    {
        $required = $opportunity->competencies->map(fn (Competency $skill) => Competency::nameKey($skill->name))->unique();

        return $required->isEmpty() ? null : round($required->filter(fn (string $name) => $listed->has($name))->count() / $required->count(), 4);
    }

    /** Straight-line distance between a student profile and a host (km); also used to build training rows. */
    public static function distance(?object $profile, ?HostEstablishment $host): ?float
    {
        return $profile?->latitude !== null && $profile?->longitude !== null && $host?->latitude !== null && $host->longitude !== null
            ? Haversine::kilometers((float) $profile->latitude, (float) $profile->longitude, (float) $host->latitude, (float) $host->longitude) : null;
    }

    /** Plain-language ranking basis stored with each recommendation and shown to coordinators. */
    public static function criteria(string $method, bool $testModel = false, bool $pastResults = false, ?string $labelSource = null): string
    {
        $past = $pastResults ? ' Past internship results at each company count for half of the order.' : '';
        if ($method !== 'logistic_regression') {
            return 'Ordered by skills match, then distance.'.$past;
        }

        return 'Ordered by skills match, distance, and past '.($labelSource === 'final_list' ? 'placements.' : 'coordinator judgments.').$past
            .($testModel ? ' Test mode: rankings use practice data, not real coordinator judgments.' : '');
    }
}
