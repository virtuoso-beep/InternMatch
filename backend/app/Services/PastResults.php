<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * Past internship results at a company (the coordinator's most important placement factor): the average of every
 * submitted evaluation from earlier placements there, both the supervisors' ratings of interns and the interns' and
 * coordinators' ratings of the company. Each evaluation counts as its total score over its maximum, shown out of 5.
 * Test evaluations count only for test students, so real recommendations use real results only.
 */
class PastResults
{
    /** @return array<int, array{rating: float, ratio: float, count: int}> keyed by host id */
    public static function forHosts(array $hostIds, bool $includeTest, ?int $exceptEnrollmentId = null): array
    {
        if ($hostIds === []) {
            return [];
        }
        $perEvaluation = DB::table('evaluations as e')
            ->join('placements as p', 'p.id', '=', 'e.placement_id')
            ->join('evaluation_scores as s', 's.evaluation_id', '=', 'e.id')
            ->join('evaluation_criteria as c', 'c.id', '=', 's.evaluation_criterion_id')
            ->whereNotNull('e.submitted_at')
            ->whereIn('p.host_establishment_id', $hostIds)
            ->when(! $includeTest, fn ($q) => $q->where('e.is_synthetic', false))
            ->when($exceptEnrollmentId, fn ($q) => $q->where('p.student_enrollment_id', '!=', $exceptEnrollmentId))
            ->groupBy('e.id', 'p.host_establishment_id')
            ->selectRaw('p.host_establishment_id as host_id, SUM(s.score) / NULLIF(SUM(c.max_score), 0) as ratio')
            ->get();

        $results = [];
        foreach ($perEvaluation->groupBy('host_id') as $hostId => $rows) {
            $ratios = $rows->pluck('ratio')->filter(fn ($r) => $r !== null)->map(fn ($r) => min(1, max(0, (float) $r)));
            if ($ratios->isNotEmpty()) {
                $ratio = $ratios->avg();
                $results[(int) $hostId] = ['rating' => round($ratio * 5, 2), 'ratio' => $ratio, 'count' => $ratios->count()];
            }
        }

        return $results;
    }

    /**
     * Rank score = half the skills match (or the learned suitability) + half the past results, both on a 0-1 scale
     * (past results: the rating out of 5 divided by 5). A company with no past results gets the average of the
     * companies that have them, so it is neither helped nor hurt. With no past results anywhere, the order is the
     * skills match alone.
     *
     * @param  array<int, float>  $base  keyed by opportunity id
     * @param  array<int, ?float>  $past  past ratio keyed by opportunity id (null = no history)
     * @return array<int, float>
     */
    public static function blend(array $base, array $past): array
    {
        $known = array_filter($past, fn ($v) => $v !== null);
        if ($base === [] || $known === []) {
            return $base;
        }
        $average = array_sum($known) / count($known);
        $out = [];
        foreach ($base as $id => $value) {
            $out[$id] = round(0.5 * (float) $value + 0.5 * ($known[$id] ?? $average), 6);
        }

        return $out;
    }
}
