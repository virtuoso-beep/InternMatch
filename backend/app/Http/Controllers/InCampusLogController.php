<?php

namespace App\Http\Controllers;

use App\Enums\EnrollmentStatus;
use App\Enums\Role;
use App\Models\InCampusLog;
use App\Notifications\PortalNotification;
use App\Services\Audit;
use App\Services\HoursPlan;
use App\Services\InCampusTraining;
use App\Services\StudentAccess;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * In-campus training hours (the batch's UM Training phase): the student logs each day, the coordinator approves or
 * returns it. Approved hours count toward the required hours and unlock deployment (InCampusTraining).
 */
class InCampusLogController extends Controller
{
    /** Student (own) or coordinator: the training summary and the days logged. */
    public function show(Request $request, int $enrollment)
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator, Role::Admin], true), 403);
        $record = StudentAccess::enrollments($request->user())->with('programTerm.program')->findOrFail($enrollment);
        $logs = InCampusLog::where('student_enrollment_id', $record->id)->orderByDesc('work_date')
            ->get(['id', 'work_date', 'minutes', 'activity', 'status', 'review_note', 'reviewed_at']);

        return response()->json(['data' => ['summary' => InCampusTraining::summary($record), 'logs' => $logs]], headers: ['Cache-Control' => 'no-store']);
    }

    /** Student: log one day of in-campus training (or correct a day not yet approved). */
    public function store(Request $request, int $enrollment)
    {
        abort_unless($request->user()->role === Role::Student, 403);
        $record = StudentAccess::enrollments($request->user())->with('programTerm.program')->findOrFail($enrollment);
        abort_unless($record->status === EnrollmentStatus::Enrolled, 422, 'This enrollment is closed.');
        $phase = InCampusTraining::phase($record->programTerm);
        abort_unless($phase, 422, 'Your batch has no in-campus training.');
        $maxHours = HoursPlan::settings($record->programTerm)['hours_per_day'];
        $today = AcademicCalendar::today();
        $last = min($phase['ends_on'], $today);
        $data = $request->validate([
            'work_date' => ['required', 'date_format:Y-m-d', 'after_or_equal:'.$phase['starts_on'], 'before_or_equal:'.$last],
            'hours' => ['required', 'numeric', 'min:0.5', 'max:'.$maxHours],
            'activity' => ['required', 'string', 'min:3', 'max:1000'],
        ], [
            'work_date.after_or_equal' => 'Pick a day within the in-campus training ('.$phase['starts_on'].' to '.$phase['ends_on'].').',
            'work_date.before_or_equal' => 'Pick a day within the in-campus training, up to today.',
            'hours.max' => 'At most '.$maxHours.' hours a day.',
        ]);
        $log = DB::transaction(function () use ($request, $record, $data) {
            $log = InCampusLog::where('student_enrollment_id', $record->id)->whereDate('work_date', $data['work_date'])->lockForUpdate()->first();
            if ($log && $log->status === 'approved') {
                throw ValidationException::withMessages(['work_date' => 'This day is already approved.']);
            }
            $log ??= new InCampusLog(['student_enrollment_id' => $record->id, 'work_date' => $data['work_date']]);
            $log->fill(['minutes' => (int) round($data['hours'] * 60), 'activity' => trim($data['activity'])]);
            $log->forceFill(['status' => 'pending', 'review_note' => null, 'reviewed_by' => null, 'reviewed_at' => null, 'is_synthetic' => (bool) $record->is_synthetic])->save();
            Audit::record($request->user(), 'in_campus.logged', $log, ['work_date' => $data['work_date'], 'minutes' => $log->minutes], $record->programTerm->program_id);

            return $log;
        });

        return response()->json(['data' => $log], 201);
    }

    /** Student: remove a day that is not approved. */
    public function destroy(Request $request, int $log)
    {
        abort_unless($request->user()->role === Role::Student, 403);
        $record = InCampusLog::whereIn('student_enrollment_id', StudentAccess::enrollments($request->user())->select('student_enrollments.id'))->findOrFail($log);
        abort_if($record->status === 'approved', 409, 'An approved day cannot be removed.');
        $record->delete();

        return response()->noContent();
    }

    /** Coordinator: days to review (Pending by default), only students of their programs and the current data mode. */
    public function index(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $filters = $request->validate(['status' => ['nullable', 'in:pending,approved,returned,all'], 'enrollment' => ['nullable', 'integer']]);
        $status = $filters['status'] ?? 'pending';
        // ?enrollment=: one student's days (the Review hours window in Pending Approvals).
        $base = fn () => InCampusLog::query()
            ->when($filters['enrollment'] ?? null, fn ($q, $id) => $q->where('student_enrollment_id', $id))
            ->whereIn('student_enrollment_id', StudentAccess::enrollments($request->user())->select('student_enrollments.id'))
            ->where('is_synthetic', SyntheticData::testView($request));
        $counts = $base()->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status');
        $rows = $base()->when($status !== 'all', fn ($q) => $q->where('status', $status))
            ->with(['studentEnrollment.student.user' => fn ($q) => $q->withTrashed()->select('id', 'name'), 'studentEnrollment.programTerm.program:id,code'])
            ->orderBy('work_date')->orderBy('id')->paginate(50);
        $rows->getCollection()->transform(fn (InCampusLog $log) => ['id' => $log->id, 'work_date' => $log->work_date->toDateString(),
            'hours' => round($log->minutes / 60, 2), 'activity' => $log->activity, 'status' => $log->status, 'review_note' => $log->review_note,
            'student' => $log->studentEnrollment->student->user?->name ?? 'Archived student account',
            'program' => $log->studentEnrollment->programTerm->program->code ?? null, 'enrollment_id' => $log->student_enrollment_id]);

        return response()->json([...$rows->toArray(), 'counts' => ['pending' => (int) ($counts['pending'] ?? 0),
            'approved' => (int) ($counts['approved'] ?? 0), 'returned' => (int) ($counts['returned'] ?? 0)]], headers: ['Cache-Control' => 'no-store']);
    }

    /** Coordinator: approve or return one day. */
    public function review(Request $request, int $log)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $data = $request->validate(['decision' => ['required', 'in:approve,return'], 'note' => ['nullable', 'string', 'max:1000', 'required_if:decision,return']],
            ['note.required_if' => 'Write what the student should fix.']);
        $record = $this->reviewable($request, [$log])->firstOrFail();
        $this->decide($request, $record, $data['decision'], $data['note'] ?? null);

        return response()->json(['data' => $record->fresh()]);
    }

    /** Coordinator: approve several pending days at once. */
    public function approveMany(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $ids = $request->validate(['ids' => ['required', 'array', 'min:1', 'max:100'], 'ids.*' => ['integer', 'distinct']])['ids'];
        $records = $this->reviewable($request, $ids)->where('status', 'pending')->get();
        foreach ($records as $record) {
            $this->decide($request, $record, 'approve', null);
        }

        return response()->json(['approved' => $records->count()]);
    }

    private function reviewable(Request $request, array $ids)
    {
        return InCampusLog::query()->whereIn('id', $ids)
            ->whereIn('student_enrollment_id', StudentAccess::enrollments($request->user())->select('student_enrollments.id'))
            ->where('is_synthetic', SyntheticData::testView($request))->with('studentEnrollment.programTerm', 'studentEnrollment.student.user');
    }

    private function decide(Request $request, InCampusLog $record, string $decision, ?string $note): void
    {
        DB::transaction(function () use ($request, $record, $decision, $note) {
            $record->forceFill(['status' => $decision === 'approve' ? 'approved' : 'returned', 'review_note' => $note,
                'reviewed_by' => $request->user()->id, 'reviewed_at' => now()])->save();
            Audit::record($request->user(), 'in_campus.'.($decision === 'approve' ? 'approved' : 'returned'), $record,
                ['work_date' => $record->work_date->toDateString(), 'minutes' => $record->minutes, 'note' => $note], $record->studentEnrollment->programTerm->program_id);
        });
        if ($decision === 'return') {
            $record->studentEnrollment->student->user?->notify(new PortalNotification('In-campus hours returned',
                'Your in-campus training log for '.$record->work_date->toFormattedDateString().' was returned: '.$note));
        }
    }
}
