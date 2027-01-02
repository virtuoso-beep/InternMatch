<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * The "Weekly Accomplishment Report" requirement. The student sends one report every week and the supervisor or
 * coordinator approves each, so when every week worked has an approved report the requirement is met without another
 * file. A file the student did send is always judged on its own. It counts once the internship is finished, or, while
 * a placement is being closed, once its hours are certified (PlacementReadiness::unmetForCompletion).
 */
class WeeklyReports
{
    /** Date of the last report, per enrollment that has finished with a report approved for every week worked. */
    public static function completedOn(array $enrollmentIds): array
    {
        if ($enrollmentIds === []) {
            return [];
        }
        $finished = DB::table('placements')->whereIn('student_enrollment_id', $enrollmentIds)->groupBy('student_enrollment_id')
            ->havingRaw("sum(status in ('pending', 'approved', 'active')) = 0 and sum(status = 'completed') > 0")
            ->pluck('student_enrollment_id')->all();

        return self::everyWeekApproved($finished);
    }

    /** Date of the last report, per enrollment where all reports are approved and no week with verified hours lacks one. */
    public static function everyWeekApproved(array $enrollmentIds): array
    {
        if ($enrollmentIds === []) {
            return [];
        }
        $approved = DB::table('journal_entries as w')->join('placements as p', 'p.id', '=', 'w.placement_id')
            ->whereIn('p.student_enrollment_id', $enrollmentIds)->whereNotIn('p.status', ['rejected', 'cancelled'])
            ->groupBy('p.student_enrollment_id')->havingRaw("sum(w.status <> 'approved') = 0")
            ->selectRaw('p.student_enrollment_id as id, date(max(coalesce(w.submitted_at, w.week_starts_on))) as done_on')
            ->pluck('done_on', 'id')->all();
        if ($approved === []) {
            return [];
        }
        // Reports are kept by the Monday of their week. The student may have changed company or station within it.
        $worked = DB::table('time_logs as l')->join('placements as p', 'p.id', '=', 'l.placement_id')
            ->whereIn('p.student_enrollment_id', array_keys($approved))->where('l.status', 'verified')
            ->distinct()->selectRaw('p.student_enrollment_id as id, date_sub(l.work_date, interval weekday(l.work_date) day) as monday');
        $reported = DB::table('journal_entries as w')->join('placements as p', 'p.id', '=', 'w.placement_id')
            ->whereIn('p.student_enrollment_id', array_keys($approved))->where('w.status', 'approved')
            ->distinct()->selectRaw('p.student_enrollment_id as id, w.week_starts_on as monday');
        $incomplete = DB::query()->fromSub($worked, 'worked')
            ->leftJoinSub($reported, 'reported', fn ($join) => $join->on('reported.id', '=', 'worked.id')->on('reported.monday', '=', 'worked.monday'))
            ->whereNull('reported.id')->distinct()->pluck('worked.id')->all();

        return array_diff_key($approved, array_flip($incomplete));
    }
}
