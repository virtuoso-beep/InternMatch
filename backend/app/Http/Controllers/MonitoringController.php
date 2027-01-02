<?php

namespace App\Http\Controllers;

use App\Enums\PlacementStatus;
use App\Enums\Role;
use App\Models\EvaluationRubric;
use App\Models\JournalEntry;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Services\Audit;
use App\Services\EarlierHours;
use App\Services\EvaluationScoring;
use App\Services\Formation;
use App\Services\InternshipSteps;
use App\Services\PlacementAccess;
use App\Services\ProgramFeatures;
use App\Services\ProgressSummary;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class MonitoringController extends Controller
{
    public function index(Request $request)
    {
        abort_if($request->user()->role === Role::Dean, 403);
        $request->validate(['include' => ['nullable', 'string', 'regex:/^(progress|evaluations)(,(progress|evaluations))?$/'],
            // Search and "Show" apply to every placement in scope, not one page; the counts cover them all.
            'search' => ['nullable', 'string', 'max:100'], 'show' => ['nullable', 'in:attention,no_evaluation,disputed'], 'host_id' => ['nullable', 'integer'],
            // A dashboard's Batch: one academic term (instead of the open terms).
            'academic_term_id' => ['nullable', 'integer', 'exists:academic_terms,id']]);
        $term = $request->integer('academic_term_id') ?: null;
        $include = array_filter(explode(',', (string) $request->query('include')));
        $search = trim((string) $request->query('search', ''));
        $base = fn () => SyntheticData::hide($request, PlacementAccess::query($request->user()), 'placements.is_synthetic')
            ->whereHas('studentEnrollment', fn ($e) => $term
                ? $e->whereHas('programTerm', fn ($p) => $p->where('academic_term_id', $term))
                : AcademicCalendar::scope($request, $e, 'program_term_id'))
            ->when($search !== '', fn ($q) => $q->where(fn ($q) => $q
                ->whereHas('studentEnrollment.student.user', fn ($u) => $u->withTrashed()->where('name', 'like', "%{$search}%"))
                ->orWhereHas('studentEnrollment.programTerm.program', fn ($p) => $p->where('code', 'like', "%{$search}%"))
                ->orWhereHas('hostEstablishment', fn ($h) => $h->where('name', 'like', "%{$search}%"))));
        $attention = fn ($q) => $q->whereHas('monitoringFlags', fn ($f) => $f->whereNull('resolved_at'));
        // Attendance the student disputes: the coordinator decides.
        $disputed = fn ($q) => $q->whereHas('timeLogs', fn ($t) => $t->where('status', 'disputed'));
        // The supervisor's evaluation of the intern (the intern's own HTE evaluation does not count here).
        $noEvaluation = fn ($q) => $q->whereDoesntHave('evaluations', fn ($e) => $e->where('status', 'submitted')->where('period', 'not like', EvaluationRubric::HTE_PERIOD.'%'));
        // A company filter (supervisors linked to several companies); the counts follow it.
        $hostId = $request->integer('host_id') ?: null;
        $scoped = fn () => $base()->when($hostId, fn ($q, $id) => $q->where('placements.host_establishment_id', $id));
        $counts = ['all' => $scoped()->count(), 'attention' => $attention($scoped())->count(), 'no_evaluation' => $noEvaluation($scoped())->count(), 'disputed' => $disputed($scoped())->count(),
            'hosts' => $base()->selectRaw('placements.host_establishment_id as host, count(*) as n')->groupBy('placements.host_establishment_id')->pluck('n', 'host')];
        $show = $request->query('show');
        $page = $scoped()->when($show === 'attention', $attention)->when($show === 'no_evaluation', $noEvaluation)->when($show === 'disputed', $disputed)->with(['studentEnrollment.student.user:id,name', 'studentEnrollment.programTerm.program:id,code', 'hostEstablishment:id,name', 'opportunity:id,title', 'supervisor:id,name', 'moa:id,status,effective_on,expires_on'])
            ->when(in_array('progress', $include, true), fn ($query) => $query->with(['studentEnrollment.programTerm.requirements.requirementType', 'studentEnrollment.programTerm.program']))
            ->when(in_array('evaluations', $include, true), fn ($query) => $query->with([
                'evaluations' => fn ($evaluations) => $evaluations->where('status', 'submitted')->where('period', 'not like', EvaluationRubric::HTE_PERIOD.'%')->orderBy('period'),
                'evaluations.evaluationRubric.criteria', 'evaluations.scores', 'evaluations.evaluator:id,name',
            ]))
            ->latest()->orderByDesc('placements.id')->paginate(30); // imported placements share one created_at
        // Lists that show progress or evaluations get them in this one response instead of one request per row.
        if (in_array('progress', $include, true)) {
            $summary = app(ProgressSummary::class);
            $earlier = EarlierHours::minutesForMany($page->getCollection()->pluck('student_enrollment_id')->unique()->values()->all());
            $page->getCollection()->each(fn (Placement $placement) => $placement->setAttribute('progress', $summary->forPlacement($placement, $earlier[$placement->student_enrollment_id] ?? 0)));
            // Attendance at a glance (one query for the page): records waiting, rejected, returned and disputed.
            $attendance = TimeLog::whereIn('placement_id', $page->getCollection()->modelKeys())->whereIn('status', ['pending', 'flagged', 'returned', 'disputed'])
                ->selectRaw('placement_id, status, count(*) as n')->groupBy('placement_id', 'status')->get()->groupBy('placement_id');
            $page->getCollection()->each(fn (Placement $placement) => $placement->setAttribute('attendance',
                ($attendance[$placement->id] ?? collect())->mapWithKeys(fn ($row) => [$row->status->value => (int) $row->n])->all() + ['pending' => 0, 'flagged' => 0, 'returned' => 0, 'disputed' => 0]));
        }
        if (in_array('evaluations', $include, true)) {
            $scoring = app(EvaluationScoring::class);
            $page->getCollection()->each(fn (Placement $placement) => $placement->evaluations->each(fn ($evaluation) => $evaluation->setAttribute('weighted_percentage', $scoring->percentage($evaluation))));
        }

        return response()->json([...$page->toArray(), 'counts' => $counts], headers: ['Cache-Control' => 'no-store']);
    }

    public function show(Request $request, int $placement, ProgressSummary $progress)
    {
        $record = PlacementAccess::query($request->user())->findOrFail($placement);

        return response()->json(['placement' => $record, 'time_logs' => $record->timeLogs()->orderByDesc('time_in')->get(), 'journals' => $record->journalEntries()->orderByDesc('week_starts_on')->get(), 'progress' => $progress->forPlacement($record),
            // What is still needed before the internship can be completed (null while it is going on).
            'finish' => in_array($request->user()->role, [Role::Coordinator, Role::Admin], true) ? InternshipSteps::checklist($record) : null,
            // Program features: the report schedule and the rotation areas the intern must cover.
            'features' => ProgramFeatures::for($record->studentEnrollment->programTerm),
            // Monday formation at UMTC (BSCRIM only; null for every other program).
            'formation' => Formation::forPlacement($record)], headers: ['Cache-Control' => 'no-store']);
    }

    private function ownActive(Request $request, int $placement): Placement
    {
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        abort_unless($request->user()->role === Role::Student && $record->status === PlacementStatus::Active, 403, 'An active internship is required for submissions.');
        abort_if($record->hours_certified_at !== null, 409, 'Hours for this deployment are certified. Logs can no longer be added or changed.');

        return $record;
    }

    public function time(Request $request, int $placement)
    {
        $record = $this->ownActive($request, $placement);
        $data = $request->validate(['id' => ['nullable', 'integer'], 'time_in' => ['required', 'date'], 'time_out' => ['required', 'date', 'after:time_in', 'before_or_equal:now'], 'break_minutes' => ['required', 'integer', 'min:0'], 'notes' => ['nullable', 'string', 'max:5000'], 'credited_minutes' => ['prohibited'], 'status' => ['prohibited']]);
        $start = CarbonImmutable::parse($data['time_in'])->utc();
        $end = CarbonImmutable::parse($data['time_out'])->utc();
        $duration = (int) $start->diffInMinutes($end);
        $workDate = $start->setTimezone(config('internmatch.timezone'))->toDateString();
        $endDate = $end->setTimezone(config('internmatch.timezone'))->toDateString();
        if ($duration > 1440 || $duration <= $data['break_minutes'] || $workDate < $record->starts_on->toDateString() || ($record->ends_on && $endDate > $record->ends_on->toDateString())) {
            throw ValidationException::withMessages(['time_in' => 'Use a positive work interval within placement dates, at most 24 hours, with breaks shorter than the interval.']);
        }
        if (in_array($workDate, config('internmatch.holidays', []), true)) {
            throw ValidationException::withMessages(['time_in' => $workDate.' is a holiday. Holidays are not internship days, so no time can be logged on them.']);
        }
        $log = DB::transaction(function () use ($request, $record, $data, $start, $end, $workDate) {
            StudentEnrollment::whereKey($record->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $log = isset($data['id']) ? $record->timeLogs()->findOrFail($data['id']) : new TimeLog(['placement_id' => $record->id]);
            abort_if($log->status?->value === 'verified', 409, 'Approved attendance cannot be edited.');
            abort_if($log->status?->value === 'disputed', 409, 'Your coordinator is still deciding on this record. Wait for their decision.');
            $overlap = TimeLog::whereHas('placement', fn ($query) => $query->where('student_enrollment_id', $record->student_enrollment_id))
                ->when($log->exists, fn ($query) => $query->where('id', '<>', $log->id))
                ->where('time_in', '<', $end)->where(fn ($query) => $query->whereNull('time_out')->orWhere('time_out', '>', $start))->exists();
            if ($overlap) {
                throw ValidationException::withMessages(['time_in' => 'This interval overlaps another recorded work interval.']);
            }
            $log->fill(['time_in' => $start, 'time_out' => $end, 'work_date' => $workDate, 'break_minutes' => $data['break_minutes'], 'notes' => $data['notes'] ?? null,
                'credited_minutes' => null, 'status' => 'pending', 'verified_by' => null, 'verified_at' => null,
                // A corrected record goes back to the supervisor as new; an old dispute no longer applies.
                'dispute_reason' => null, 'disputed_at' => null])->save();
            Audit::record($request->user(), 'time_log.submitted', $log, ['work_date' => $workDate], $record->studentEnrollment->programTerm->program_id);

            return $log;
        });

        return response()->json(['data' => $log], 201);
    }

    public function verify(Request $request, TimeLog $timeLog)
    {
        Gate::authorize('verify', $timeLog);
        $data = $request->validate(['status' => ['required', Rule::in(['verified', 'flagged'])], 'notes' => ['required_if:status,flagged', 'nullable', 'string', 'max:5000'], 'credited_minutes' => ['prohibited']]);
        DB::transaction(function () use ($request, $timeLog, $data) {
            StudentEnrollment::whereKey($timeLog->placement->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $log = TimeLog::whereKey($timeLog->id)->lockForUpdate()->firstOrFail();
            Gate::authorize('verify', $log);
            abort_if($log->status->value === 'verified', 409, 'This attendance is already approved.');
            // Disputed and returned records are the coordinator's to decide.
            abort_unless(in_array($log->status->value, ['pending', 'flagged'], true), 409, 'This record is with the coordinator now.');
            abort_if($log->placement->hours_certified_at !== null, 409, 'Hours for this deployment are already certified by the coordinator.');
            abort_unless($log->time_out, 422, 'A complete time interval is required.');
            $minutes = (int) $log->time_in->diffInMinutes($log->time_out) - $log->break_minutes;
            abort_if($minutes <= 0 || $minutes > 1440, 422, 'The recorded work duration is invalid.');
            $log->update(['status' => $data['status'], 'credited_minutes' => $data['status'] === 'verified' ? $minutes : null, 'verified_by' => $request->user()->id, 'verified_at' => now(), 'notes' => $data['notes'] ?? $log->notes]);
            Audit::record($request->user(), 'time_log.reviewed', $log, ['status' => $data['status'], 'credited_minutes' => $log->credited_minutes], $log->placement->studentEnrollment->programTerm->program_id);
            if ($data['status'] === 'flagged') {
                $log->placement->studentEnrollment->student->user?->notify(new PortalNotification('Attendance rejected',
                    'Your supervisor rejected your attendance for '.$log->work_date->format('M j').'. Open My Internship to correct it or dispute it.', ['url' => '/student/internship']));
            }
        });

        return response()->json(['data' => $timeLog->fresh()]);
    }

    /** Student: disagree with a rejected record. The coordinator decides (Approve or Return). */
    public function dispute(Request $request, TimeLog $timeLog)
    {
        $record = $this->ownActive($request, $timeLog->placement_id);
        $data = $request->validate(['reason' => ['required', 'string', 'min:10', 'max:2000']],
            ['reason.min' => 'Explain in at least 10 characters why the record is correct.']);
        DB::transaction(function () use ($request, $record, $timeLog, $data) {
            StudentEnrollment::whereKey($record->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $log = TimeLog::whereKey($timeLog->id)->lockForUpdate()->firstOrFail();
            abort_unless($log->status->value === 'flagged', 409, 'Only a record your supervisor rejected can be disputed.');
            $log->update(['status' => 'disputed', 'dispute_reason' => $data['reason'], 'disputed_at' => now()]);
            $programId = $record->studentEnrollment->programTerm->program_id;
            Audit::record($request->user(), 'time_log.disputed', $log, ['reason' => $data['reason']], $programId);
            $coordinators = User::where('role', Role::Coordinator)->where('status', 'active')
                ->where('is_synthetic', (bool) $record->is_synthetic)
                ->whereHas('programs', fn ($programs) => $programs->whereKey($programId))->get();
            foreach ($coordinators as $coordinator) {
                $coordinator->notify(new PortalNotification('Attendance disputed',
                    ($request->user()->name).' disputes a rejected attendance record ('.$log->work_date->format('M j').'). Open Internship Progress to decide.', ['url' => '/coordinator/progress']));
            }
        });

        return response()->json(['data' => $timeLog->fresh()]);
    }

    /** Coordinator: decide a disputed record. Approve counts the hours; Return sends it back to the student to correct. */
    public function resolve(Request $request, TimeLog $timeLog)
    {
        $user = $request->user();
        abort_unless($user->role === Role::Coordinator && $user->isAssignedToProgramTerm($timeLog->placement->studentEnrollment->program_term_id), 403);
        $data = $request->validate(['decision' => ['required', 'in:approve,return'], 'note' => ['required', 'string', 'min:5', 'max:2000']],
            ['note.required' => 'Write the reason for your decision.']);
        DB::transaction(function () use ($user, $timeLog, $data) {
            StudentEnrollment::whereKey($timeLog->placement->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $log = TimeLog::whereKey($timeLog->id)->lockForUpdate()->firstOrFail();
            abort_unless($log->status->value === 'disputed', 409, 'Only a disputed record can be decided here.');
            abort_if($log->placement->hours_certified_at !== null, 409, 'Hours for this deployment are already certified.');
            if ($data['decision'] === 'approve') {
                abort_unless($log->time_out, 422, 'A complete time interval is required.');
                $minutes = (int) $log->time_in->diffInMinutes($log->time_out) - $log->break_minutes;
                abort_if($minutes <= 0 || $minutes > 1440, 422, 'The recorded work duration is invalid.');
                $log->update(['status' => 'verified', 'credited_minutes' => $minutes, 'verified_by' => $user->id, 'verified_at' => now(), 'notes' => 'Coordinator: '.$data['note']]);
            } else {
                $log->update(['status' => 'returned', 'credited_minutes' => null, 'notes' => $data['note']]);
            }
            Audit::record($user, 'time_log.dispute_resolved', $log, ['decision' => $data['decision'], 'note' => $data['note'], 'credited_minutes' => $log->credited_minutes],
                $log->placement->studentEnrollment->programTerm->program_id);
            $log->placement->studentEnrollment->student->user?->notify(new PortalNotification(
                $data['decision'] === 'approve' ? 'Attendance approved' : 'Attendance returned',
                $data['decision'] === 'approve'
                    ? 'Your coordinator approved your disputed attendance for '.$log->work_date->format('M j').'.'
                    : 'Your coordinator returned your attendance for '.$log->work_date->format('M j').'. Open My Internship, read why, then correct it.',
                ['url' => '/student/internship']));
        });

        return response()->json(['data' => $timeLog->fresh()]);
    }

    public function journal(Request $request, int $placement)
    {
        $record = $this->ownActive($request, $placement);
        $data = $request->validate(['week_starts_on' => ['required', 'date_format:Y-m-d', 'before_or_equal:'.now(config('internmatch.timezone', 'Asia/Manila'))->toDateString()], 'content' => ['required', 'string', 'max:30000'], 'status' => ['required', Rule::in(['draft', 'submitted'])]]);
        $week = CarbonImmutable::parse($data['week_starts_on']);
        abort_unless($week->isMonday() && $week->endOfWeek()->gte($record->starts_on) && (! $record->ends_on || $week->lte($record->ends_on)), 422, 'Choose the Monday of a week within the placement period.');
        // Programs with a report every two weeks: the report starts on the first Monday of each 2-week period.
        abort_unless(ProgramFeatures::reportStartsOn($record, $week), 422, 'This program has one report every two weeks. Choose the first Monday of a 2-week period.');
        $journal = DB::transaction(function () use ($record, $data, $request) {
            StudentEnrollment::whereKey($record->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $entry = $record->journalEntries()->firstOrNew(['week_starts_on' => $data['week_starts_on']]);
            abort_if(in_array($entry->status?->value, ['submitted', 'approved'], true), 409, 'A submitted or approved journal cannot be edited.');
            $entry->fill([...$data, 'submitted_at' => $data['status'] === 'submitted' ? now() : null])->save();
            Audit::record($request->user(), 'journal.saved', $entry, ['status' => $data['status']], $record->studentEnrollment->programTerm->program_id);

            return $entry;
        });

        return response()->json(['data' => $journal]);
    }

    public function reviewJournal(Request $request, JournalEntry $journal)
    {
        $user = $request->user();
        abort_unless($user->role === Role::Coordinator && $user->isAssignedToProgramTerm($journal->placement->studentEnrollment->program_term_id), 403);
        $data = $request->validate(['status' => ['required', Rule::in(['approved', 'rejected'])], 'comments' => ['required_if:status,rejected', 'nullable', 'string', 'max:5000']]);
        DB::transaction(function () use ($request, $journal, $data) {
            StudentEnrollment::whereKey($journal->placement->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $entry = JournalEntry::whereKey($journal->id)->lockForUpdate()->firstOrFail();
            abort_unless($entry->status->value === 'submitted', 409);
            $entry->update(['status' => $data['status'], 'review_comments' => $data['comments'] ?? null]);
            Audit::record($request->user(), 'journal.reviewed', $entry, $data, $journal->placement->studentEnrollment->programTerm->program_id);
            $journal->placement->studentEnrollment->student->user->notify(new PortalNotification('Journal review saved', 'Journal for '.$entry->week_starts_on->toDateString().': '.$data['status'].'. '.($data['comments'] ?? '')));
        });

        return response()->json(['data' => $journal->fresh()]);
    }
}
