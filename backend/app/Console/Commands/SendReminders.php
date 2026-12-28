<?php

namespace App\Console\Commands;

use App\Enums\AccountStatus;
use App\Models\EvaluationRubric;
use App\Models\Placement;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Services\Formation;
use App\Services\ProgramFeatures;
use App\Services\ProgressSummary;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Daily reminders in the notification bell (never e-mail), for every program:
 *   students:    a requirement due within 3 days or overdue, no hours logged for 2+ working days, a returned time log,
 *                last week's journal not submitted, a visit or meeting tomorrow, the company evaluation before term ends;
 *   supervisors: the intern evaluation (F-13050-010) when the semester ends within 7 days.
 *   BSCRIM only: Monday formation at UMTC (students the day before; supervisors once per placement).
 * Each reminder is sent once per item (its key is stored with the notification), so nobody is reminded twice.
 */
class SendReminders extends Command
{
    protected $signature = 'internmatch:send-reminders {--dry-run : Count what would be sent without sending}';

    protected $description = 'Send deadline, time log, journal, meeting and evaluation reminders to students and supervisors';

    private int $sent = 0;

    private CarbonImmutable $today;

    /** Whether the reminder being sent is about test data (set per student or placement). */
    private bool $test = false;

    public function handle(): int
    {
        if (! config('internmatch.reminders_enabled', true)) {
            $this->info('Reminders are switched off (INTERNMATCH_REMINDERS=false).');

            return self::SUCCESS;
        }
        $zone = config('internmatch.timezone', 'Asia/Manila');
        $this->today = CarbonImmutable::now($zone)->startOfDay();
        $this->requirements($zone);
        Placement::query()->whereIn('status', ['active', 'completed'])
            ->with(['studentEnrollment.student.user', 'studentEnrollment.programTerm.academicTerm', 'supervisor', 'hostEstablishment:id,name'])
            ->each(fn (Placement $placement) => $this->placement($placement, $zone));
        $this->info(($this->option('dry-run') ? 'Reminders that would be sent: ' : 'Reminders sent: ').$this->sent.'.');

        return self::SUCCESS;
    }

    /** Document requirements due within 3 days, or overdue by up to 7 days, that the student has not handed in. */
    private function requirements(string $zone): void
    {
        $rows = DB::table('program_term_requirements as r')
            ->join('requirement_types as t', 't.id', '=', 'r.requirement_type_id')
            ->join('student_enrollments as e', 'e.program_term_id', '=', 'r.program_term_id')
            ->join('students as s', 's.id', '=', 'e.student_id')
            ->where('t.kind', 'document')->whereNotNull('r.due_at')
            ->whereBetween('r.due_at', [$this->today->subDays(7)->utc(), $this->today->addDays(4)->utc()])
            ->whereNotExists(fn ($q) => $q->from('requirement_submissions as x')->whereColumn('x.student_enrollment_id', 'e.id')
                ->whereColumn('x.program_term_requirement_id', 'r.id')->whereIn('x.status', ['submitted', 'under_review', 'approved']))
            ->select('r.id as requirement', 'r.due_at', 't.name', 'e.id as enrollment', 'e.is_synthetic', 's.user_id')->get();
        foreach ($rows as $row) {
            $due = CarbonImmutable::parse($row->due_at, 'UTC')->setTimezone($zone);
            $late = $due->lt(CarbonImmutable::now($zone));
            $this->test = (bool) $row->is_synthetic;
            $this->remind((int) $row->user_id, ($late ? 'req-late:' : 'req:').$row->requirement.':'.$row->enrollment,
                $late ? 'Requirement overdue' : 'Requirement due soon',
                sprintf('%s was due on %s. Upload it in Requirements.', $row->name, $due->format('M j, g:i A')),
                '/student/requirements', $late ? null : sprintf('%s is due on %s. Upload it in Requirements.', $row->name, $due->format('M j, g:i A')));
        }
    }

    private function placement(Placement $placement, string $zone): void
    {
        $this->test = (bool) $placement->is_synthetic;
        $student = $placement->studentEnrollment?->student?->user;
        $term = $placement->studentEnrollment?->programTerm?->academicTerm;
        $termEnds = $term?->ends_on ? CarbonImmutable::parse($term->ends_on->toDateString(), $zone) : null;
        $endsSoon = $termEnds && $this->today->lte($termEnds) && $this->today->diffInDays($termEnds) <= 7;

        if ($student && $placement->status->value === 'active') {
            // Hours: nothing logged for 2 or more working days.
            $last = $placement->timeLogs()->max('time_in');
            $from = $last ? CarbonImmutable::parse($last, 'UTC')->setTimezone($zone)->startOfDay()->addDay()
                : ($placement->starts_on ? CarbonImmutable::parse($placement->starts_on->toDateString(), $zone) : null);
            if ($from && $from->lt($this->today) && ProgressSummary::workingDays($from, $this->today) >= 2) {
                $this->remind($student->id, 'dtr:'.$placement->id.':'.$from->toDateString(), 'Log your hours',
                    sprintf('No hours are logged since %s. Add your time logs in My Internship so your hours count.', $from->format('M j')),
                    '/student/internship');
            }
            // Attendance rejected by the supervisor or returned by the coordinator.
            foreach ($placement->timeLogs()->whereIn('status', ['flagged', 'returned'])->pluck('id') as $logId) {
                $this->remind($student->id, 'log-returned:'.$logId, 'Attendance needs correction',
                    'An attendance record was sent back. Open My Internship, read why, then correct and resubmit it.', '/student/internship');
            }
            // The last finished report period (a week, or two weeks when the program chose that), when the student worked in it.
            $every = ProgramFeatures::for($placement->studentEnrollment->programTerm)['report_every_weeks'];
            $monday = $this->today->startOfWeek()->subWeeks($every);
            if (! ProgramFeatures::reportStartsOn($placement, $monday)) {
                $monday = $monday->subWeek();
            }
            $periodEnd = $monday->addWeeks($every);
            $worked = $periodEnd->lte($this->today) && $placement->timeLogs()->whereBetween('time_in', [$monday->utc(), $periodEnd->utc()])->exists();
            $done = DB::table('journal_entries')->where('placement_id', $placement->id)->whereDate('week_starts_on', $monday->toDateString())
                ->whereIn('status', ['submitted', 'approved'])->exists();
            if ($worked && ! $done) {
                $this->remind($student->id, 'journal:'.$placement->id.':'.$monday->toDateString(), $every === 2 ? 'Report missing' : 'Weekly journal missing',
                    sprintf($every === 2 ? 'Submit your report for the 2 weeks starting %s in My Internship.' : 'Submit your journal for the week of %s in My Internship.', $monday->format('M j')), '/student/internship');
            }
            // Monday formation (BSCRIM only): remind the intern the day before; tell the supervisor once per placement.
            if (Formation::appliesTo($placement->studentEnrollment->programTerm?->program)) {
                $next = Formation::nextFor($placement, $this->today->addDay());
                $info = Formation::info();
                if ($next && $next->isSameDay($this->today->addDay())) {
                    $this->remind($student->id, 'formation:'.$placement->id.':'.$next->toDateString(), 'Formation tomorrow',
                        sprintf('Monday formation at %s, %s. Go to %s after the formation.', $info['place'], $info['time'], $placement->hostEstablishment?->name ?? 'your company'),
                        '/student/internship');
                }
                if ($placement->supervisor) {
                    $this->remind($placement->supervisor->id, 'formation-supervisor:'.$placement->id, 'Monday formation for your intern',
                        sprintf('%s attends formation at %s every Monday at %s, then reports to you.', $student->name, $info['place'], $info['time']),
                        '/supervisor/interns');
                }
            }
            // A visit or meeting set for tomorrow.
            $tomorrow = $this->today->addDay()->toDateString();
            foreach (DB::table('monitoring_visits')->where('placement_id', $placement->id)->whereDate('held_on', $tomorrow)->get() as $visit) {
                $this->remind($student->id, 'visit:'.$visit->id, $visit->kind === 'meeting' ? 'Meeting tomorrow' : 'Coordinator visit tomorrow',
                    sprintf('Your coordinator has a %s with you on %s%s.', $visit->kind === 'meeting' ? 'meeting' : 'visit',
                        $this->today->addDay()->format('M j'), $visit->mode === 'online' ? ' (online)' : ''), '/student/internship');
            }
        }

        if (! $endsSoon) {
            return;
        }
        $evaluations = $placement->evaluations()->where('status', 'submitted')->pluck('period');
        // The intern rates the company before the semester ends.
        if ($student && ! $evaluations->contains(fn ($period) => EvaluationRubric::isHtePeriod($period))) {
            $this->remind($student->id, 'hte-eval:'.$placement->id.':'.$termEnds->toDateString(), 'Evaluate your company',
                sprintf('The semester ends on %s. Fill in the company evaluation in My Internship > Evaluations.', $termEnds->format('M j')),
                '/student/internship');
        }
        // The supervisor rates the intern before the semester ends.
        $supervisor = $placement->supervisor;
        if ($supervisor && ! $evaluations->contains(fn ($period) => ! EvaluationRubric::isHtePeriod($period))) {
            $this->remind($supervisor->id, 'eval:'.$placement->id.':'.$termEnds->toDateString(), 'Evaluation due',
                sprintf('Please evaluate %s before the semester ends on %s.', $student?->name ?? 'your intern', $termEnds->format('M j')),
                '/supervisor/evaluations');
        }
    }

    private function remind(int $userId, string $key, string $title, string $body, string $url, ?string $soonBody = null): void
    {
        $user = User::query()->whereKey($userId)->where('status', AccountStatus::Active)->first();
        if (! $user) {
            return;
        }
        $already = DB::table('notifications')->where('notifiable_type', $user->getMorphClass())->where('notifiable_id', $user->id)
            ->where('data->reminder_key', $key)->exists();
        if ($already) {
            return;
        }
        $this->sent++;
        if (! $this->option('dry-run')) {
            $user->notify(new PortalNotification($title, $soonBody ?? $body, ['url' => $url, 'reminder_key' => $key], $this->test));
        }
    }
}
