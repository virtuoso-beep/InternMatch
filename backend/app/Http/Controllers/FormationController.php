<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\FormationAttendance;
use App\Models\Program;
use App\Models\StudentEnrollment;
use App\Notifications\PortalNotification;
use App\Services\Audit;
use App\Services\Formation;
use App\Services\StudentAccess;
use App\Support\SyntheticData;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/** Monday formation attendance (BSCRIM only): the coordinator marks each intern Present, Late, Absent or Excused. */
class FormationController extends Controller
{
    public function index(Request $request)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Coordinator, Role::Admin], true), 403);
        $programs = $this->programs($request);
        $zone = config('internmatch.timezone');
        $today = CarbonImmutable::now($zone)->startOfDay();
        if ($programs === []) {
            return response()->json(['applies' => false, ...Formation::info()]);
        }
        $request->validate(['date' => ['nullable', 'date_format:Y-m-d']]);
        $date = Formation::latestOnOrBefore($request->filled('date') ? CarbonImmutable::parse($request->string('date'), $zone) : $today);
        $marked = FormationAttendance::query()->whereIn('student_enrollment_id', $this->expected($request, $date)->pluck('student_enrollments.id'))
            ->whereDate('held_on', $date->toDateString())->get()->keyBy('student_enrollment_id');
        $students = $this->expected($request, $date)->with(['student.user' => fn ($q) => $q->withTrashed(), 'placements' => fn ($q) => $this->covering($q, $date)->with('hostEstablishment:id,name')])
            ->get()->map(fn (StudentEnrollment $e) => ['enrollment_id' => $e->id, 'name' => $e->student->user?->name ?? 'Archived student account',
                'student_number' => $e->student->student_number, 'company' => $e->placements->first()?->hostEstablishment?->name,
                'status' => $marked[$e->id]->status ?? null, 'note' => $marked[$e->id]->note ?? null, 'is_synthetic' => (bool) $e->is_synthetic])
            ->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values();
        $mondays = collect(range(0, 11))->map(fn ($i) => Formation::latestOnOrBefore($today->subWeeks($i)))->unique()->values()
            ->map(fn ($d) => ['date' => $d->toDateString(), 'label' => $d->format('D, M j, Y')]);

        return response()->json(['applies' => true, ...Formation::info(), 'programs' => $programs, 'date' => $date->toDateString(),
            'date_label' => $date->format('l, M j, Y'), 'dates' => $mondays, 'students' => $students]);
    }

    public function store(Request $request)
    {
        $user = $request->user();
        abort_unless($user->role === Role::Coordinator, 403, 'Formation attendance is recorded by the practicum coordinator.');
        abort_if($this->programs($request) === [], 403, 'Monday formation applies to BSCRIM only.');
        $zone = config('internmatch.timezone');
        $data = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
            'records' => ['required', 'array', 'min:1', 'max:500'],
            'records.*.enrollment_id' => ['required', 'integer', 'distinct'],
            'records.*.status' => ['required', Rule::in(FormationAttendance::STATUSES)],
            'records.*.note' => ['nullable', 'string', 'max:255'],
        ]);
        $date = CarbonImmutable::parse($data['date'], $zone)->startOfDay();
        if (! Formation::isFormationDay($date)) {
            throw ValidationException::withMessages(['date' => 'Formation is held on Mondays that are not holidays. Choose a Monday.']);
        }
        if ($date->gt(CarbonImmutable::now($zone)->startOfDay())) {
            throw ValidationException::withMessages(['date' => 'Attendance can be recorded on or after the formation day, not before.']);
        }
        $expected = $this->expected($request, $date)->get()->keyBy('id');
        $unknown = collect($data['records'])->pluck('enrollment_id')->reject(fn ($id) => $expected->has($id));
        if ($unknown->isNotEmpty()) {
            throw ValidationException::withMessages(['records' => 'Some students are not BSCRIM interns deployed on '.$date->format('M j, Y').'.']);
        }
        $absent = [];
        DB::transaction(function () use ($user, $data, $date, $expected, &$absent) {
            foreach ($data['records'] as $row) {
                $enrollment = $expected[$row['enrollment_id']];
                $record = FormationAttendance::firstOrNew(['student_enrollment_id' => $enrollment->id, 'held_on' => $date->toDateString()]);
                $was = $record->status;
                $record->fill(['status' => $row['status'], 'note' => isset($row['note']) ? trim($row['note']) ?: null : null, 'recorded_by' => $user->id, 'is_synthetic' => (bool) $enrollment->is_synthetic])->save();
                if ($row['status'] === 'absent' && $was !== 'absent') {
                    $absent[] = $enrollment;
                }
            }
            Audit::record($user, 'formation.recorded', $expected->first(), ['held_on' => $date->toDateString(), 'count' => count($data['records'])], $expected->first()->programTerm->program_id);
        });
        foreach ($absent as $enrollment) {
            $enrollment->student?->user?->notify(new PortalNotification('Absent at Monday formation',
                'You were marked absent at the '.$date->format('M j').' formation at UMTC. Talk to your practicum coordinator.', ['url' => '/student/internship']));
        }

        return response()->json(['data' => ['saved' => count($data['records'])]]);
    }

    /** The coordinator's (or admin's) programs that have Monday formation. */
    private function programs(Request $request): array
    {
        $query = $request->user()->role === Role::Admin ? Program::query() : $request->user()->programs();

        return $query->where('is_active', true)->get(['programs.id', 'programs.code'])
            ->filter(fn (Program $p) => Formation::appliesTo($p))->map(fn ($p) => $p->code)->values()->all();
    }

    /** BSCRIM interns in the user's scope who were deployed on $date. */
    private function expected(Request $request, CarbonImmutable $date): Builder
    {
        $ids = Program::query()->whereIn('code', $this->programs($request))->pluck('id');

        return SyntheticData::hide($request, StudentAccess::enrollments($request->user())
            ->whereHas('programTerm', fn ($q) => $q->whereIn('program_id', $ids))
            ->whereHas('placements', fn ($q) => $this->covering($q, $date)), 'student_enrollments.is_synthetic')
            ->with('programTerm', 'student.user');
    }

    private function covering($query, CarbonImmutable $date)
    {
        return $query->whereIn('status', ['active', 'completed', 'incomplete'])->whereDate('starts_on', '<=', $date->toDateString())
            ->where(fn ($q) => $q->whereNull('ends_on')->orWhereDate('ends_on', '>=', $date->toDateString()));
    }
}
