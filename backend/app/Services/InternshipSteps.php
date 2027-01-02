<?php

namespace App\Services;

use App\Models\Placement;
use App\Models\StudentEnrollment;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The next step of each student's internship: what has to happen now and who does it. It only reads; the coordinator,
 * supervisor and student still do every step themselves. Uses the same checks as the Start and End buttons.
 */
class InternshipSteps
{
    /** Work for the coordinator first, then what waits for others, then what needs nothing. */
    private const ORDER = ['disputed', 'start', 'finish', 'short', 'approval', 'blocked', 'incomplete', 'attendance', 'correct', 'documents', 'evaluation', 'ongoing', 'not_yet', 'done'];

    /** The placement that counts now: the open one, else the latest. */
    public static function main(StudentEnrollment $enrollment): ?Placement
    {
        return self::places($enrollment)->sortBy(fn (Placement $p) => [
            match ($p->status->value) {
                'active' => 0, 'approved' => 1, 'pending' => 2, default => 3
            }, -($p->starts_on?->getTimestamp() ?? 0), -$p->id,
        ])->first();
    }

    /** The student's placements in date order, without rejected and cancelled ones. */
    public static function places(StudentEnrollment $enrollment): Collection
    {
        return collect($enrollment->placements)->reject(fn (Placement $p) => in_array($p->status->value, ['rejected', 'cancelled'], true))
            ->sortBy(fn (Placement $p) => [$p->starts_on?->getTimestamp() ?? 0, $p->id])->values();
    }

    /**
     * @param  EloquentCollection<int, StudentEnrollment>  $enrollments  with placements and programTerm.program loaded
     * @return array<int, array<string, mixed>> keyed by enrollment id
     */
    public static function for(EloquentCollection $enrollments): array
    {
        $mains = $enrollments->mapWithKeys(fn ($e) => [$e->id => self::main($e)])->filter();
        // Each placement knows its own enrollment, so nothing is loaded again per student.
        $enrollments->each(fn ($e) => collect($e->placements)->each(fn (Placement $p) => $p->setRelation('studentEnrollment', $e)));
        $logs = DB::table('time_logs')->whereIn('placement_id', $enrollments->flatMap(fn ($e) => $e->placements->pluck('id')))
            ->groupBy('placement_id', 'status')->selectRaw('placement_id, status, COUNT(*) as n, COALESCE(SUM(credited_minutes), 0) as minutes')->get()->groupBy('placement_id');
        $count = fn (Placement $p, string ...$status) => (int) $logs->get($p->id, collect())->whereIn('status', $status)->sum('n');
        $verified = fn (Placement $p) => (int) $logs->get($p->id, collect())->where('status', 'verified')->sum('minutes');

        $start = PlacementCompletion::startProblems($mains->filter(fn ($p) => $p->status->value === 'approved')->values());
        $active = $mains->filter(fn ($p) => $p->status->value === 'active');
        $inCampus = InCampusTraining::countingMinutes($enrollments);
        $before = EarlierHours::minutesForMany($enrollments->modelKeys());
        $today = now(config('internmatch.timezone'))->toDateString();
        $hours = [];
        foreach ($mains as $id => $main) {
            // As PlacementCompletion::end() counts them: this placement, earlier finished ones, in-campus training, and earlier semesters.
            $earlier = collect($enrollments->find($id)->placements)->filter(fn ($p) => $p->id !== $main->id && in_array($p->status->value, ['completed', 'incomplete'], true))->sum('certified_minutes');
            $hours[$id] = ($main->certified_minutes ?? $verified($main)) + (int) $earlier + ($inCampus[$id] ?? 0) + ($before[$id] ?? 0);
        }
        $required = fn (Placement $p) => (int) $p->studentEnrollment->programTerm->program->required_ojt_hours;
        $enough = fn (int $id, Placement $p) => $required($p) === 0 || $hours[$id] >= $required($p) * 60;
        // Finishing: the hours are complete, the period is over, or the hours are already certified.
        $finishing = $active->filter(fn ($p, $id) => ($required($p) > 0 && $enough($id, $p)) || $p->hours_certified_at !== null
            || ($p->ends_on !== null && $p->ends_on->toDateString() < $today));
        $documents = app(PlacementReadiness::class)->unmetForCompletionMany($enrollments->only($finishing->keys()->all()));
        $evaluations = $finishing->isEmpty() ? [] : PlacementCompletion::missingEvaluationsForMany($finishing->values());

        $steps = [];
        foreach ($enrollments as $enrollment) {
            $main = $mains->get($enrollment->id);
            if (! $main) {
                continue;
            }
            $disputed = $count($main, 'disputed');
            $pending = $count($main, 'pending');
            $correct = $count($main, 'flagged', 'returned');
            $checklist = null;
            if ($finishing->has($enrollment->id)) {
                $checklist = [
                    'hours' => ['done' => $enough($enrollment->id, $main), 'minutes' => $hours[$enrollment->id], 'required' => $required($main)],
                    // Rejected records do not count and do not stop the finish; the student may still correct them.
                    'attendance' => ['done' => $disputed + $pending === 0, 'disputed' => $disputed, 'pending' => $pending, 'to_correct' => $correct],
                    'documents' => ['done' => $documents[$enrollment->id] === [], 'missing' => $documents[$enrollment->id]],
                    'supervisor_evaluation' => ['done' => ! isset($evaluations[$main->id]['supervisor'])],
                    'student_evaluation' => ['done' => ! isset($evaluations[$main->id]['student'])],
                    'certified' => $main->hours_certified_at !== null,
                ];
            }
            [$code, $who, $text] = self::step($main, $start[$main->id] ?? [], $checklist, $disputed, $pending, $correct, $hours[$enrollment->id], $required($main));
            $steps[$enrollment->id] = ['code' => $code, 'who' => $who, 'text' => $text, 'order' => (int) array_search($code, self::ORDER, true),
                'disputed' => $disputed, 'pending' => $pending, 'minutes' => $hours[$enrollment->id], 'checklist' => $checklist];
        }

        return $steps;
    }

    /** The finishing checklist of one active placement, or null while the internship is still going on. */
    public static function checklist(Placement $placement): ?array
    {
        if ($placement->status->value !== 'active') {
            return null;
        }
        $enrollment = StudentEnrollment::query()->with(['placements', 'programTerm.program'])->find($placement->student_enrollment_id);

        return self::for(new EloquentCollection([$enrollment]))[$enrollment->id]['checklist'] ?? null;
    }

    /** @return array{0: string, 1: string, 2: string} code, who does it, what to do */
    private static function step(Placement $main, array $start, ?array $check, int $disputed, int $pending, int $correct, int $minutes, int $required): array
    {
        $records = fn (int $n) => $n.' attendance '.($n === 1 ? 'record' : 'records');
        $left = self::hours(max(0, $required * 60 - $minutes));

        switch ($main->status->value) {
            case 'pending':
                return ['approval', 'you', 'Approve or reject this placement'];
            case 'approved':
                // The date alone is nothing to do; anything else comes first.
                $first = array_key_first(array_diff_key($start, ['not_yet' => 1])) ?? array_key_first($start);

                return match ($first) {
                    null => ['start', 'you', 'Ready to start'],
                    'not_yet' => ['not_yet', 'none', $main->starts_on ? 'Starts on '.$main->starts_on->format('M j, Y') : 'No start date yet'],
                    'supervisor' => ['blocked', 'you', 'Assign a supervisor'],
                    'dean' => ['blocked', 'dean', 'The Dean must approve the Final Placement List first'],
                    'period_ended' => ['blocked', 'you', 'The period ended and it was never started'],
                    'documents' => ['blocked', 'you', 'Approve the missing documents'],
                    'clearances' => ['blocked', 'you', 'Mark the health checks as cleared'],
                    'in_campus' => ['blocked', 'you', 'Finish the in-campus training hours'],
                    'hours_done' => ['blocked', 'you', 'The required hours are already complete'],
                    default => ['blocked', 'you', 'The student is no longer enrolled'],
                };
            case 'completed':
                return ['done', 'none', 'Completed'];
            case 'incomplete':
                return $required > 0 && $minutes >= $required * 60 ? ['done', 'none', 'Hours complete'] : ['incomplete', 'you', $left.' hours left. Extend it or place the student again'];
        }
        if ($disputed > 0) {
            return ['disputed', 'you', 'Decide '.$records($disputed).' the student disputes'];
        }
        if ($check === null) {
            return ['ongoing', 'none', $pending > 0 ? 'Ongoing. The supervisor has '.$records($pending).' to approve' : 'Ongoing'];
        }
        if ($pending > 0) {
            // Approving them will add hours; until then the student is this much short.
            return ['attendance', 'supervisor', 'Approve '.$records($pending).($check['hours']['done'] ? '' : '. '.$left.' hours short')];
        }
        if (! $check['hours']['done']) {
            if ($correct > 0) {
                return ['correct', 'student', 'Correct '.$records($correct).'. '.$left.' hours short'];
            }

            return ['short', 'you', $left.' hours short. End it as incomplete, then extend it or place the student again'];
        }
        if (! $check['documents']['done']) {
            return ['documents', 'you', 'Approve the missing documents'];
        }
        if (! $check['supervisor_evaluation']['done']) {
            return ['evaluation', 'supervisor', "Submit the intern's evaluation"];
        }
        if (! $check['student_evaluation']['done']) {
            return ['evaluation', 'student', 'Submit the evaluation of the company'];
        }

        return ['finish', 'you', 'Ready to complete'];
    }

    public static function hours(int $minutes): string
    {
        return rtrim(rtrim(number_format($minutes / 60, 1, '.', ''), '0'), '.');
    }
}
