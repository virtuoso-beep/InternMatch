<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Services\HostAccess;
use App\Services\HostManagement;
use App\Services\PlacementAccess;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;

class HostController extends Controller
{
    public function index(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Admin, Role::Coordinator, Role::Supervisor], true), 403);

        // Search and the location tabs apply to every establishment in scope, not one page; counts cover them all.
        $filters = $request->validate(['search' => ['nullable', 'string', 'max:100'], 'location' => ['nullable', 'in:recorded,missing']]);
        $search = trim($filters['search'] ?? '');
        $base = fn () => SyntheticData::hide($request, HostAccess::query($request->user()), 'host_establishments.is_synthetic')
            // ?archived=1: the Archive view (archived records only); otherwise archived ones are left out unless include_archived.
            ->when($request->boolean('archived'), fn ($query) => $query->whereNotNull('archived_at'))
            ->when(! $request->boolean('archived') && ! $request->boolean('include_archived'), fn ($query) => $query->whereNull('archived_at'))
            ->when($search !== '', fn ($q) => $q->where(fn ($q) => $q->where('name', 'like', "%{$search}%")->orWhere('code', 'like', "%{$search}%")->orWhere('city', 'like', "%{$search}%")));
        $recorded = fn ($q) => $q->whereNotNull('latitude')->whereNotNull('longitude');
        $missing = fn ($q) => $q->where(fn ($q) => $q->whereNull('latitude')->orWhereNull('longitude'));
        $counts = ['all' => $base()->count(), 'recorded' => $recorded($base())->count(), 'missing' => $missing($base())->count()];
        $location = $filters['location'] ?? null;
        $page = $base()->when($location === 'recorded', $recorded)->when($location === 'missing', $missing)->orderBy('name')->paginate(50);

        return response()->json([...$page->toArray(), 'counts' => $counts], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request)
    {
        return response()->json(['data' => HostManagement::create($request->user(), $request->all())], 201);
    }

    public function update(Request $request, int $host)
    {
        $record = HostAccess::query($request->user())->findOrFail($host);

        return response()->json(['data' => HostManagement::update($request->user(), $record, $request->all())]);
    }

    /** Add host: the reference code the new host gets when none is typed. */
    public function nextCode(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Admin, Role::Coordinator], true), 403);

        return response()->json(['code' => HostManagement::nextCode()]);
    }

    public function capacities(Request $request, int $host)
    {
        $record = HostAccess::query($request->user())->findOrFail($host);

        return response()->json(['data' => HostManagement::capacities($request->user(), $record)]);
    }

    public function updateCapacity(Request $request, int $host)
    {
        $record = HostAccess::query($request->user())->findOrFail($host);
        HostManagement::updateCapacity($request->user(), $record, $request->all());

        return $this->capacities($request, $host);
    }

    /**
     * The interns placed at this establishment, newest semester first: status, certified (or logged) hours and dates.
     * Only internships the viewer may see are listed; test records follow "Include test data".
     */
    public function interns(Request $request, int $host)
    {
        abort_unless(in_array($request->user()->role, [Role::Admin, Role::Coordinator, Role::Supervisor], true), 403);
        $record = HostAccess::query($request->user())->findOrFail($host);
        $placements = SyntheticData::hide($request, PlacementAccess::query($request->user()), 'placements.is_synthetic')
            ->where('host_establishment_id', $record->id)
            ->with(['studentEnrollment.student.user:id,name', 'studentEnrollment.programTerm.academicTerm', 'studentEnrollment.programTerm.program:id,code,required_ojt_hours', 'supervisor:id,name'])
            ->withSum(['timeLogs as logged_minutes' => fn ($q) => $q->where('status', 'verified')], 'credited_minutes')
            ->get();
        $rows = $placements->map(function ($placement) {
            $term = $placement->studentEnrollment->programTerm->academicTerm;
            $minutes = $placement->certified_minutes ?? (int) $placement->logged_minutes;

            return [
                'id' => $placement->id,
                'student' => $placement->studentEnrollment->student->user?->name ?? 'Archived student account',
                'student_number' => $placement->studentEnrollment->student->student_number,
                'program' => $placement->studentEnrollment->programTerm->program->code,
                'term_id' => $term?->id,
                'term' => $term ? AcademicCalendar::label($term, true) : 'No term',
                'term_starts_on' => $term?->starts_on?->toDateString(),
                'term_open' => (bool) $term?->is_active,
                'status' => $placement->status->value,
                'hours' => round($minutes / 60, 2),
                'required_hours' => (int) ($placement->studentEnrollment->programTerm->program->required_ojt_hours ?: 0),
                'starts_on' => $placement->starts_on?->toDateString(),
                'ends_on' => $placement->ends_on?->toDateString(),
                'supervisor' => $placement->supervisor?->name,
                'is_synthetic' => (bool) $placement->is_synthetic,
            ];
        })->sortBy([['term_starts_on', 'desc'], ['student', 'asc']])->values();

        // The coordinator's own evaluations of this company (F-13050-026, "By Students & Coordinator"), one per term.
        $companyEvaluations = in_array($request->user()->role, [Role::Admin, Role::Coordinator], true)
            ? Evaluation::query()->whereIn('placement_id', $placements->modelKeys())->where('period', EvaluationRubric::HTE_COORDINATOR_PERIOD)
                ->where('status', 'submitted')->with(['evaluator:id,name', 'scores', 'placement.studentEnrollment.programTerm.academicTerm'])->get()
                ->map(fn ($evaluation) => [
                    'id' => $evaluation->id, 'placement_id' => $evaluation->placement_id, 'evaluator' => $evaluation->evaluator?->name,
                    'term' => ($t = $evaluation->placement->studentEnrollment->programTerm->academicTerm) ? AcademicCalendar::label($t, true) : null,
                    'submitted_on' => $evaluation->submitted_at?->toDateString(),
                    'mean' => $evaluation->scores->isEmpty() ? null : round((float) $evaluation->scores->avg('score'), 2),
                    'comments' => $evaluation->comments,
                ])->values()
            : [];

        return response()->json(['data' => $rows, 'company_evaluations' => $companyEvaluations], headers: ['Cache-Control' => 'no-store']);
    }
}
