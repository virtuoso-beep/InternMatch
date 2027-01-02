<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Competency;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Services\Audit;
use App\Services\EnrollmentProvisioning;
use App\Services\HostAccess;
use App\Services\PlacementAccess;
use App\Services\StudentAccess;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AcademicController extends Controller
{
    /**
     * The batches (academic terms) a dashboard can show, newest first, with the one it opens on: the current term.
     * Test terms are listed only while "Include test data" is on. Supervisors see the terms of their own interns.
     */
    public function batches(Request $request)
    {
        $user = $request->user();
        $terms = AcademicTerm::query()->whereNull('archived_at')
            ->where('is_synthetic', SyntheticData::testView($request))
            ->when($user->role === Role::Supervisor, fn ($query) => $query->whereIn('id', ProgramTerm::query()
                ->whereIn('id', StudentEnrollment::query()->whereHas('placements', fn ($p) => $p->whereIn('id', PlacementAccess::query($user)->select('id')))->select('program_term_id'))
                ->select('academic_term_id')))
            ->orderByDesc('starts_on')->get();
        // ?closed=1: only the terms that are over (History), grouped by term on list pages.
        if ($request->boolean('closed')) {
            $terms = $terms->reject(fn (AcademicTerm $term) => $term->is_active)->values();
        }
        $current = AcademicCalendar::current($terms);
        // Students per batch that this person can see, real and test apart, so the page can tell an empty batch
        // and move to one with test data when "Include test data" is turned on.
        $visible = $user->role === Role::Supervisor
            ? StudentEnrollment::query()->whereHas('placements', fn ($p) => $p->whereIn('id', PlacementAccess::query($user)->select('id')))
            : StudentAccess::enrollments($user);
        $counts = $visible->join('program_terms as batch_pt', 'batch_pt.id', '=', 'student_enrollments.program_term_id')
            ->whereIn('batch_pt.academic_term_id', $terms->modelKeys())
            ->selectRaw('batch_pt.academic_term_id as term, student_enrollments.is_synthetic as test, COUNT(*) as n')
            ->groupBy('batch_pt.academic_term_id', 'student_enrollments.is_synthetic')->get();
        $count = fn (int $term, bool $test) => (int) ($counts->first(fn ($r) => (int) $r->term === $term && (bool) $r->test === $test)?->n ?? 0);

        return response()->json([
            'current_id' => $current?->id,
            // Official holidays (not internship days), for date calculations on the pages.
            'holidays' => config('internmatch.holidays', []),
            'data' => $terms->map(fn (AcademicTerm $term) => [
                'id' => $term->id,
                'label' => AcademicCalendar::label($term),
                'label_with_dates' => AcademicCalendar::label($term, true),
                'starts_on' => $term->starts_on?->toDateString(),
                'ends_on' => $term->ends_on?->toDateString(),
                'is_open' => (bool) $term->is_active,
                'is_synthetic' => (bool) $term->is_synthetic,
                'students' => $count($term->id, false),
                'test_students' => $count($term->id, true),
            ])->values(),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    public function reference(Request $request)
    {
        $programs = Program::where('is_active', true);
        if (in_array($request->user()->role, [Role::Coordinator, Role::Dean], true)) {
            $programs->whereIn('id', $request->user()->programs()->select('programs.id'));
        }
        // Competencies come from the programs' own lists, each with the programs it belongs to, so a coordinator
        // only sees (and the form only offers) the competencies of the programs chosen, never another program's.
        $programIds = (clone $programs)->pluck('id');
        $lists = DB::table('program_competencies')->whereIn('program_id', $programIds)->get(['competency_id', 'program_id'])->groupBy('competency_id');
        // Test skills show only in Test data, and only where the program has no real skill with the same name.
        $skills = SyntheticData::shared($request, Competency::where('is_active', true))->where('code', 'not like', 'STU-%')->whereIn('id', $lists->keys())->orderBy('name')->get(['id', 'name', 'is_synthetic']);
        $real = $skills->where('is_synthetic', false)->flatMap(fn ($c) => $lists[$c->id]->map(fn ($row) => $row->program_id.'|'.Competency::nameKey($c->name)))->flip();
        $competencies = $skills->map(fn ($c) => ['id' => $c->id, 'name' => $c->name, 'program_ids' => $lists[$c->id]->pluck('program_id')
            ->reject(fn ($id) => $c->is_synthetic && $real->has($id.'|'.Competency::nameKey($c->name)))->map(fn ($id) => (int) $id)->values()])
            ->filter(fn ($c) => $c['program_ids']->isNotEmpty())->values();

        return response()->json([
            'hosts' => SyntheticData::shared($request, HostAccess::query($request->user()), 'host_establishments.is_synthetic')->orderBy('name')->get(['id', 'name']),
            'programs' => $programs->orderByRaw(Program::DISPLAY_ORDER)->get(['id', 'code', 'name', 'required_ojt_hours']),
            'terms' => AcademicTerm::where('is_active', true)->whereNull('archived_at')->where('is_synthetic', SyntheticData::testView($request))->orderByDesc('starts_on')->get(),
            'competencies' => $competencies,
        ]);
    }

    public function storeTerm(Request $request)
    {
        abort_unless($request->user()->hasPermission(Permission::ManageAcademicRecords), 403);
        $data = $request->validate([
            'code' => ['required', 'string', 'max:50', 'unique:academic_terms'],
            'academic_year' => ['required', 'string', 'max:30'], 'name' => ['required', 'string', 'max:255'],
            'starts_on' => ['required', 'date'], 'ends_on' => ['required', 'date', 'after_or_equal:starts_on'],
        ]);
        $term = DB::transaction(function () use ($request, $data) {
            // A semester belongs to the environment it was added in: Test data switch on = a test semester.
            $term = new AcademicTerm($data);
            $term->forceFill(['is_synthetic' => SyntheticData::savingAsTest()])->save();
            Audit::record($request->user(), 'academic_term.created', $term, $data);

            return $term;
        });

        return response()->json(['data' => $term], 201);
    }

    public function enroll(Request $request)
    {
        $record = EnrollmentProvisioning::create($request->user(), $request->all());

        return response()->json(['data' => $record], 201);
    }
}
