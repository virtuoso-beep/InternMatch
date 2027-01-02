<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Services\Audit;
use App\Services\EarlierHours;
use App\Services\InternshipSteps;
use App\Services\PlacementAccess;
use App\Services\ProgressSummary;
use App\Support\AcademicCalendar;
use App\Support\PersonName;
use App\Support\SyntheticData;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\Request;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;

/** Coordinator: Internship Progress. One row per student with the next step, however many stations they had. */
class InternshipProgressController extends Controller
{
    private const PER_PAGE = 30;

    public function index(Request $request, ProgressSummary $summary)
    {
        $this->allow($request);
        $data = $request->validate(['search' => ['nullable', 'string', 'max:100'], 'show' => ['nullable', 'in:you,attention,disputed'], 'page' => ['nullable', 'integer', 'min:1']]);
        $enrollments = $this->enrollments($request, trim((string) ($data['search'] ?? '')));
        $steps = InternshipSteps::for($enrollments);
        $history = AcademicCalendar::wantsHistory($request);
        $mains = $enrollments->mapWithKeys(fn ($e) => [$e->id => InternshipSteps::main($e)]);
        $flagged = DB::table('monitoring_flags')->whereIn('placement_id', $mains->filter()->pluck('id'))->whereNull('resolved_at')->pluck('placement_id')->flip();
        $groups = [
            'you' => fn ($e) => $steps[$e->id]['who'] === 'you',
            'attention' => fn ($e) => $flagged->has($mains[$e->id]->id),
            'disputed' => fn ($e) => $steps[$e->id]['disputed'] > 0,
        ];
        // The work first: the coordinator's steps, then what waits for others, then students with nothing to do.
        $sorted = $enrollments->sortBy(fn ($e) => [$steps[$e->id]['order'], mb_strtolower((string) $e->student->user?->name), $e->id])->values();
        $listed = isset($data['show']) ? $sorted->filter($groups[$data['show']])->values() : $sorted;
        $page = new LengthAwarePaginator($listed->forPage((int) ($data['page'] ?? 1), self::PER_PAGE)->values(), $listed->count(), self::PER_PAGE, (int) ($data['page'] ?? 1));
        $page->getCollection()->loadMissing(['programTerm.requirements.requirementType', 'programTerm.academicTerm']);

        $earlier = EarlierHours::minutesForMany($page->getCollection()->pluck('id')->all());

        return response()->json([
            ...$page->through(function (StudentEnrollment $e) use ($steps, $mains, $summary, $earlier) {
                $e->placements->each(fn (Placement $p) => $p->setRelation('studentEnrollment', $e));

                return ['enrollment_id' => $e->id, 'student' => $this->name($e), 'program' => $e->programTerm->program->code, 'step' => $steps[$e->id],
                    'progress' => $summary->forPlacement($mains[$e->id], $earlier[$e->id] ?? 0), 'main_id' => $mains[$e->id]->id,
                    'placements' => InternshipSteps::places($e)->map(fn (Placement $p) => $this->place($p, $e))->all()];
            })->toArray(),
            'counts' => ['all' => $sorted->count(), ...array_map(fn ($in) => $sorted->filter($in)->count(), $groups)],
            // Everyone who is ready, on every page, for starting or completing several at once.
            'ready' => ['start' => $history ? [] : $this->ready($sorted, $steps, $mains, 'start'), 'finish' => $history ? [] : $this->ready($sorted, $steps, $mains, 'finish')],
            'remind' => $history ? null : $this->remindInfo($request, $this->waiting($enrollments, $steps, $mains)),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    /** Reminds each supervisor once a day, in their notifications, of the attendance and evaluations waiting for them. */
    public function remind(Request $request)
    {
        $this->allow($request);
        $enrollments = $this->enrollments($request, '');
        $steps = InternshipSteps::for($enrollments);
        $waiting = $this->waiting($enrollments, $steps, $enrollments->mapWithKeys(fn ($e) => [$e->id => InternshipSteps::main($e)]));
        $sent = 0;
        foreach ($waiting as $supervisorId => $work) {
            // One at a time per supervisor, so two coordinators pressing together send one reminder.
            $sent += (int) DB::transaction(function () use ($request, $supervisorId, $work) {
                $supervisor = User::whereKey($supervisorId)->lockForUpdate()->first();
                if ($this->remindedToday($request, [$supervisorId])->isNotEmpty()) {
                    return false;
                }
                $parts = array_filter([
                    $work['records'] ? $work['records'].' attendance '.($work['records'] === 1 ? 'record' : 'records').' to approve' : null,
                    $work['evaluations'] ? $work['evaluations'].' '.($work['evaluations'] === 1 ? 'evaluation' : 'evaluations').' to submit' : null,
                ]);
                $supervisor->notify(new PortalNotification('Waiting for you',
                    'The practicum coordinator reminds you: '.implode(' and ', $parts).' for '.$this->names($work['students']).'.',
                    ['url' => $work['records'] ? '/supervisor/interns' : '/supervisor/evaluations', 'reminder_key' => $this->key($request)], SyntheticData::testView($request)));

                return true;
            });
        }
        if ($sent > 0) {
            Audit::record($request->user(), 'supervisors.reminded', $request->user(), ['supervisors' => $sent]);
        }

        return response()->json(['sent' => $sent]);
    }

    private function allow(Request $request): void
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
    }

    /** Students with a placement in the viewer's programs, for the current terms or History. */
    private function enrollments(Request $request, string $search): Collection
    {
        $mine = fn () => SyntheticData::hide($request, PlacementAccess::query($request->user()), 'placements.is_synthetic')->whereNotIn('placements.status', ['rejected', 'cancelled']);

        return AcademicCalendar::scope($request, StudentEnrollment::query(), 'student_enrollments.program_term_id')
            ->whereIn('student_enrollments.id', $mine()->select('placements.student_enrollment_id'))
            ->when($search !== '', fn ($q) => $q->where(fn ($q) => $q
                ->whereHas('student.user', fn ($u) => $u->withTrashed()->where('name', 'like', "%{$search}%"))
                ->orWhereHas('programTerm.program', fn ($p) => $p->where('code', 'like', "%{$search}%"))
                ->orWhereHas('placements', fn ($p) => $p->whereNotIn('status', ['rejected', 'cancelled'])->whereHas('hostEstablishment', fn ($h) => $h->where('name', 'like', "%{$search}%")))))
            ->with(['student.user' => fn ($u) => $u->withTrashed(), 'programTerm.program', 'placements' => fn ($p) => $p->where('is_synthetic', SyntheticData::testView($request)),
                'placements.hostEstablishment:id,name', 'placements.opportunity:id,title', 'placements.supervisor:id,name,status'])
            ->get();
    }

    private function name(StudentEnrollment $e): string
    {
        return $e->student->user?->name ?? 'Archived student account';
    }

    /** The shape the records window of the page expects. */
    private function place(Placement $p, StudentEnrollment $e): array
    {
        return ['id' => $p->id, 'status' => $p->status->value, 'starts_on' => $p->starts_on?->toDateString(), 'ends_on' => $p->ends_on?->toDateString(),
            'host_establishment' => ['name' => $p->hostEstablishment?->name], 'opportunity' => ['title' => $p->opportunity?->title],
            'supervisor' => $p->supervisor ? ['name' => $p->supervisor->name] : null,
            'student_enrollment' => ['student' => ['user' => ['name' => $this->name($e)]], 'program_term' => ['program' => ['code' => $e->programTerm->program->code]]]];
    }

    private function ready($enrollments, array $steps, $mains, string $code): array
    {
        return $enrollments->filter(fn ($e) => $steps[$e->id]['code'] === $code)->map(fn ($e) => ['placement_id' => $mains[$e->id]->id, 'student' => $this->name($e),
            'company' => $mains[$e->id]->hostEstablishment?->name, 'hours' => InternshipSteps::hours($steps[$e->id]['minutes'])])->values()->all();
    }

    /** @return array<int, array{records: int, evaluations: int, students: list<string>}> what waits, per active supervisor id */
    private function waiting($enrollments, array $steps, $mains): array
    {
        $waiting = [];
        foreach ($enrollments as $e) {
            $main = $mains[$e->id];
            if ($main->status->value !== 'active' || ! $main->supervisor || $main->supervisor->status !== AccountStatus::Active) {
                continue;
            }
            $check = $steps[$e->id]['checklist'];
            $evaluation = $check !== null && ! $check['supervisor_evaluation']['done'] ? 1 : 0;
            if ($steps[$e->id]['pending'] + $evaluation === 0) {
                continue;
            }
            $row = $waiting[$main->supervisor_id] ?? ['records' => 0, 'evaluations' => 0, 'students' => []];
            $waiting[$main->supervisor_id] = ['records' => $row['records'] + $steps[$e->id]['pending'], 'evaluations' => $row['evaluations'] + $evaluation,
                'students' => [...$row['students'], (string) PersonName::format($this->name($e))]];
        }

        return $waiting;
    }

    private function remindInfo(Request $request, array $waiting): array
    {
        $done = $this->remindedToday($request, array_keys($waiting));
        $left = array_diff_key($waiting, $done->flip()->all());

        return ['supervisors' => count($left), 'records' => array_sum(array_column($left, 'records')), 'evaluations' => array_sum(array_column($left, 'evaluations')),
            'reminded_today' => $done->count()];
    }

    private function key(Request $request): string
    {
        return 'coordinator-reminder:'.AcademicCalendar::today().':'.(int) SyntheticData::testView($request);
    }

    private function remindedToday(Request $request, array $supervisorIds)
    {
        return $supervisorIds === [] ? collect() : DB::table('notifications')->where('notifiable_type', (new User)->getMorphClass())->whereIn('notifiable_id', $supervisorIds)
            ->where('data->reminder_key', $this->key($request))->distinct()->pluck('notifiable_id')->map(fn ($id) => (int) $id);
    }

    /** "Ana, Bea and 3 more" */
    private function names(array $names): string
    {
        $names = array_values(array_unique($names));
        if (count($names) > 3) {
            return implode(', ', array_slice($names, 0, 2)).' and '.(count($names) - 2).' more';
        }

        return count($names) === 1 ? $names[0] : implode(', ', array_slice($names, 0, -1)).' and '.end($names);
    }
}
