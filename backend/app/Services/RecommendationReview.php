<?php

namespace App\Services;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\Competency;
use App\Models\Recommendation;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class RecommendationReview
{
    /** How the reason of an answer starts when the coordinator saved the suggestion as shown. */
    public const KEPT = 'The suggestion was shown and the coordinator kept it.';

    public static function explanation(Recommendation $record): string
    {
        $snapshot = $record->snapshot ?? [];

        return implode("\n", [
            'Opportunity: '.($snapshot['opportunity_title'] ?? 'Not recorded'),
            'Host: '.($snapshot['host_name'] ?? 'Not recorded'),
            'Similarity score: '.number_format($record->similarity_score, 2).' (how closely the skills fit the tasks; not a percentage)',
            'Straight-line distance: '.($record->distance_km === null ? 'Unknown' : number_format($record->distance_km, 2).' km'),
            'Available slots at generation: '.$record->capacity_at_time,
            'Agreement status at generation: '.$record->moa_status_at_time,
            'Rank: '.$record->rank,
            'Tasks: '.($snapshot['tasks'] ?? 'Not recorded'),
            'Ranking basis: '.self::rankingBasis($record),
            'Generated: '.$record->generated_at?->toDateTimeString(),
        ]);
    }

    /** Plain-language ranking basis; recommendations saved before 2026-11-22 stored technical wording. */
    public static function rankingBasis(Recommendation $record): string
    {
        $criteria = (string) ($record->snapshot['criteria'] ?? '');
        if (str_starts_with($criteria, 'Ordered by')) {
            return $criteria;
        }

        return GenerateRecommendations::criteria((string) $record->ranking_method, (bool) ($record->snapshot['ranker']['synthetic'] ?? false));
    }

    public static function query(User $actor): Builder
    {
        $query = Recommendation::query();
        if ($actor->role !== Role::Coordinator || ! $actor->hasPermission(Permission::DecidePlacements)) {
            return $query->whereRaw('1 = 0');
        }

        return $query->whereIn('student_enrollment_id', StudentAccess::enrollments($actor)->select('student_enrollments.id'));
    }

    /**
     * Ids of the newest approved judgment of each student and opportunity. Lists are generated again whenever
     * something changes, so a judgment belongs to the student and the opportunity, not to one saved list.
     */
    public static function latestJudgmentIds(?iterable $enrollmentIds = null): \Illuminate\Database\Query\Builder
    {
        return DB::table('placement_judgments as pj')->join('recommendations as pr', 'pr.id', '=', 'pj.recommendation_id')
            ->whereNotNull('pj.approved_at')->whereNull('pj.set_aside_at') // set aside: kept on record, never counted
            ->when($enrollmentIds !== null, fn ($q) => $q->whereIn('pr.student_enrollment_id', $enrollmentIds))
            ->groupBy('pr.student_enrollment_id', 'pr.opportunity_id')->selectRaw('MAX(pj.id) as id');
    }

    /** Student-and-opportunity pairs ("enrollment-opportunity") where the student was really placed at that company. */
    public static function trainedPairs(iterable $enrollmentIds): Collection
    {
        return DB::table('placements as pl')->join('opportunities as o', 'o.host_establishment_id', '=', 'pl.host_establishment_id')
            ->whereIn('pl.student_enrollment_id', $enrollmentIds)->whereIn('pl.status', ['approved', 'active', 'completed'])
            ->distinct()->selectRaw("concat(pl.student_enrollment_id, '-', o.id) as pair")->pluck('pair')->flip();
    }

    /**
     * The needed skills and whether the student lists each, as saved with the list. A list saved before the company's
     * skills were recorded has none; the skills recorded now are used then, so the coordinator has something to compare.
     */
    public static function competencies(Recommendation $record): array
    {
        $saved = $record->snapshot['competencies'] ?? [];
        if ($saved !== [] || ! $record->opportunity || $record->opportunity->competencies->isEmpty()) {
            return $saved;
        }
        $listed = $record->studentEnrollment->student->studentCompetencies->pluck('competency.name')->filter()->mapWithKeys(fn ($name) => [Competency::nameKey($name) => true]);

        return $record->opportunity->competencies->map(fn ($skill) => ['name' => $skill->name, 'listed' => $listed->has(Competency::nameKey($skill->name))])->values()->all();
    }

    /**
     * A suggested answer for the coordinator to check; it is never a judgment by itself and is not stored.
     * Based on the final list: the company where the student was placed is Suitable. The list does not say that the
     * other companies did not fit, so those go by skills: at least half of the needed skills is Suitable, fewer is not.
     * When the company listed no skills, the student's own ranking decides: one of the 3 best matches is Suitable. Station rotation programs (BSCRIM) go by skills only:
     * the rotation sends every student to almost every station, so being placed there says nothing about fit.
     *
     * @return array{judgment: ?string, reason: string}
     */
    public static function suggest(Recommendation $record, bool $trainedHere): array
    {
        $skills = collect(self::competencies($record));
        $has = $skills->filter(fn ($skill) => $skill['listed'] ?? ($skill['level'] ?? null) !== null)->count();
        $count = $skills->isEmpty() ? 'The company listed no needed skills.' : "Has {$has} of {$skills->count()} needed skills.";
        if ($trainedHere && ! RecommendationLearning::isRotation($record->studentEnrollment->programTerm->program->code)) {
            return ['judgment' => 'suitable', 'reason' => 'On the final list for this company. '.$count];
        }
        if ($skills->isEmpty()) {
            return match (true) {
                $record->rank === null => ['judgment' => null, 'reason' => $count],
                $record->rank <= 3 => ['judgment' => 'suitable', 'reason' => $count." One of the student's 3 best matches."],
                default => ['judgment' => 'unsuitable', 'reason' => $count." Not one of the student's 3 best matches."],
            };
        }

        return ['judgment' => $has * 2 >= $skills->count() ? 'suitable' : 'unsuitable', 'reason' => $count];
    }

    /**
     * Saves the answers a coordinator gave, under that coordinator's name and the time of answering. The reason says
     * whether the suggestion was shown first (the short page of up to 5 students) and whether the coordinator kept it. A student and company already judged is left as it is.
     */
    public static function confirmAnswers(User $actor, array $answers, bool $suggestionShown = false): int
    {
        return DB::transaction(function () use ($actor, $answers, $suggestionShown) {
            $records = self::query($actor)->whereIn('id', array_column($answers, 'id'))->lockForUpdate()->get()->keyBy('id');
            abort_if($records->count() !== count($answers), 404);
            $enrollments = $records->pluck('student_enrollment_id')->unique();
            $trained = self::trainedPairs($enrollments);
            $judged = DB::table('placement_judgments as j')->join('recommendations as r', 'r.id', '=', 'j.recommendation_id')
                ->whereNull('j.set_aside_at')->whereIn('r.student_enrollment_id', $enrollments)->selectRaw("concat(r.student_enrollment_id, '-', r.opportunity_id) as pair")->pluck('pair')->flip();
            $saved = 0;
            foreach ($answers as $answer) {
                $record = $records[$answer['id']];
                $pair = $record->student_enrollment_id.'-'.$record->opportunity_id;
                if ($judged->has($pair)) {
                    continue;
                }
                $suggestion = self::suggest($record, $trained->has($pair));
                $how = match (true) {
                    $suggestionShown && $suggestion['judgment'] === $answer['judgment'] => self::KEPT,
                    $suggestionShown && $suggestion['judgment'] !== null => 'The suggestion was shown and the coordinator changed it.',
                    $suggestion['judgment'] === null => 'Answered by the coordinator. There was no suggestion.',
                    $suggestion['judgment'] === $answer['judgment'] => 'Answered by the coordinator before seeing the suggestion. Same as the suggestion.',
                    default => 'Answered by the coordinator before seeing the suggestion. Different from the suggestion.',
                };
                self::record($actor, $record, ['judgment' => $answer['judgment'], 'reason' => $how.' '.$suggestion['reason'], 'confirm' => true]);
                $judged[$pair] = true;
                $saved++;
            }

            return $saved;
        });
    }

    public static function record(User $actor, Recommendation $recommendation, array $input): int
    {
        abort_unless($actor->role === Role::Coordinator && $actor->hasPermission(Permission::DecidePlacements), 403);
        $data = Validator::make($input, [
            'judgment' => ['required', Rule::in(['suitable', 'unsuitable', 'uncertain'])],
            'reason' => ['required', 'string', 'min:10', 'max:5000'],
            'confirm' => ['accepted'],
        ])->validate();

        return DB::transaction(function () use ($actor, $recommendation, $data) {
            $record = self::query($actor)->lockForUpdate()->findOrFail($recommendation->id);
            $id = DB::table('placement_judgments')->insertGetId([
                'recommendation_id' => $record->id, 'coordinator_id' => $actor->id,
                'judgment' => $data['judgment'], 'reason' => $data['reason'],
                'approved_by' => $actor->id, 'approved_at' => now(),
                'created_at' => now(), 'updated_at' => now(),
            ]);
            Audit::record($actor, 'recommendation.judgment_recorded', $record,
                ['judgment_id' => $id, 'judgment' => $data['judgment'], 'reason' => $data['reason']],
                $record->studentEnrollment->programTerm->program_id);

            return $id;
        });
    }
}
