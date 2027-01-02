<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * Hours a student brings from earlier semesters of the same program. A practicum can run over two semesters
 * (BSCRIM: 270 + 270 = 540), so the hours of the earlier ones count toward the program's required hours.
 *
 * Only earlier semesters count, never later ones: the first semester shows 270 of 540, the second 540 of 540.
 * When the earlier semesters already reached the required hours, that internship was finished and a new
 * enrollment starts again from zero.
 */
class EarlierHours
{
    public static function minutes(int $enrollmentId): int
    {
        return self::minutesForMany([$enrollmentId])[$enrollmentId] ?? 0;
    }

    /**
     * @param  array<int>  $enrollmentIds
     * @return array<int, int> minutes keyed by enrollment id; students without earlier hours are left out
     */
    public static function minutesForMany(array $enrollmentIds): array
    {
        if ($enrollmentIds === []) {
            return [];
        }
        $rows = DB::table('student_enrollments as e')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->join('academic_terms as t', 't.id', '=', 'pt.academic_term_id')
            ->join('programs as p', 'p.id', '=', 'pt.program_id')
            ->join('student_enrollments as b', fn ($join) => $join->on('b.student_id', '=', 'e.student_id')->on('b.is_synthetic', '=', 'e.is_synthetic')->on('b.id', '<>', 'e.id'))
            ->join('program_terms as bpt', fn ($join) => $join->on('bpt.id', '=', 'b.program_term_id')->on('bpt.program_id', '=', 'pt.program_id'))
            ->join('academic_terms as bt', fn ($join) => $join->on('bt.id', '=', 'bpt.academic_term_id')->on('bt.starts_on', '<', 't.starts_on'))
            ->whereIn('e.id', $enrollmentIds)
            ->get(['e.id', 'b.id as earlier_id', 'p.required_ojt_hours as required']);
        if ($rows->isEmpty()) {
            return [];
        }
        $own = PlacementReadiness::ownMinutes($rows->pluck('earlier_id')->unique()->values()->all());

        return $rows->groupBy('id')->map(function ($group) use ($own) {
            $minutes = $group->sum(fn ($row) => $own[$row->earlier_id] ?? 0);
            $required = (int) $group->first()->required * 60;

            return $required > 0 && $minutes >= $required ? 0 : $minutes;
        })->filter()->all();
    }
}
