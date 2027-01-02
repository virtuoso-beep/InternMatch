<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\Opportunity;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\Audit;
use App\Services\CohortAllocation;
use App\Services\HostAccess;
use App\Services\InCampusTraining;
use App\Services\PlacementReadiness;
use App\Services\RecommendationFreshness;
use App\Services\RecommendationReview;
use App\Services\StudentAccess;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AllocationController extends Controller
{
    public function index(Request $request, PlacementReadiness $readiness)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $terms = ProgramTerm::whereIn('program_id', $request->user()->programs()->select('programs.id'))
            // Batches are per program + semester + academic year, for the open semesters only (closed ones are History).
            ->whereHas('academicTerm', fn ($q) => $q->where('is_active', true)->where('is_synthetic', SyntheticData::testView($request)))->with(['program', 'academicTerm'])->get();
        $enrollments = AcademicCalendar::scope($request, SyntheticData::hide($request, StudentAccess::enrollments($request->user()), 'student_enrollments.is_synthetic'))->with('student.user')->get();
        // The batches are already loaded above; only an enrollment outside them reads its own.
        $enrollments->each(fn ($e) => ($batch = $terms->find($e->program_term_id)) && $e->setRelation('programTerm', $batch));
        $enrollments->loadMissing('programTerm.program');
        // Batches (latest 20) and manual placements are listed separately, so a manual placement never hides the batch.
        $manual = fn ($query) => $query->where('constraints_snapshot->source', 'manual');
        $proposals = DB::table('placement_proposals')->whereIn('program_term_id', $terms->pluck('id'))
            ->where(fn ($query) => $query->whereNull('constraints_snapshot->source')->orWhere('constraints_snapshot->source', '<>', 'manual'))
            ->orderByDesc('id')->limit(20)->get()
            ->concat(DB::table('placement_proposals')->whereIn('program_term_id', $terms->pluck('id'))->where($manual)->orderByDesc('id')->limit(500)->get());
        $items = SyntheticData::hide($request, DB::table('placement_proposal_items as i'), 'e.is_synthetic')->join('student_enrollments as e', 'e.id', '=', 'i.student_enrollment_id')->join('students as s', 's.id', '=', 'e.student_id')->join('users as u', 'u.id', '=', 's.user_id')->leftJoin('opportunities as o', 'o.id', '=', 'i.opportunity_id')->leftJoin('host_establishments as h', 'h.id', '=', 'o.host_establishment_id')->leftJoin('recommendations as r', 'r.id', '=', 'i.recommendation_id')->whereIn('i.placement_proposal_id', $proposals->pluck('id'))->select(['i.*', 'u.name as student_name', 'e.year_level', 'o.title as opportunity_title', 'h.name as host_name', 'r.similarity_score', 'r.distance_km'])->orderBy('i.id')->get()->groupBy('placement_proposal_id');
        // A student's newest entry is the one to decide; older ones were replaced by a later batch (History).
        $newest = $items->flatten(1)->groupBy('student_enrollment_id')->map(fn ($rows) => $rows->max('id'));
        $items->flatten(1)->each(fn ($item) => $item->superseded = $item->id !== $newest[$item->student_enrollment_id]);
        foreach ($proposals as $proposal) {
            $proposal->source = json_decode($proposal->constraints_snapshot, true)['source'] ?? null;
            $proposal->items = $items->get($proposal->id, collect())->values();
        }
        $hosts = HostAccess::query($request->user())->pluck('id');
        $reasons = $readiness->reasonsForMany($enrollments);
        // The company the coordinator last marked Suitable on the Recommendations page (the newest judgment of each
        // student and company counts): Pending Approvals selects it for the student. Only ready students need it.
        $readyIds = $enrollments->pluck('id')->filter(fn ($id) => $reasons[$id] === [])->values();
        $suitable = $readyIds->isEmpty() ? collect() : DB::table('placement_judgments as j')->join('recommendations as r', 'r.id', '=', 'j.recommendation_id')
            ->whereIn('j.id', RecommendationReview::latestJudgmentIds($readyIds)->pluck('id'))
            ->where('j.judgment', 'suitable')->orderByDesc('j.id')->get(['r.opportunity_id', 'r.student_enrollment_id'])
            ->groupBy('student_enrollment_id')->map(fn ($rows) => $rows->pluck('opportunity_id')->unique()->values()->all());

        // The company and real status of students who already have a placement: the open one, else the latest
        // (a rotation student has one per station).
        $placedIds = $enrollments->pluck('id')->filter(fn ($id) => str_contains(implode(' ', $reasons[$id]), 'already has a current or completed placement'))->values();
        $placements = $placedIds->isEmpty() ? collect() : DB::table('placements as pl')->join('host_establishments as h', 'h.id', '=', 'pl.host_establishment_id')
            ->whereIn('pl.student_enrollment_id', $placedIds)->whereIn('pl.status', ['pending', 'approved', 'active', 'completed'])
            ->orderByRaw("pl.status = 'completed'")->orderByDesc('pl.starts_on')->orderByDesc('pl.id')
            ->get(['pl.student_enrollment_id', 'pl.status', 'h.name as host_name'])->groupBy('student_enrollment_id')
            ->map(fn ($rows) => ['host_name' => $rows[0]->host_name, 'status' => $rows[0]->status, 'count' => $rows->count()]);

        return response()->json(['holidays' => config('internmatch.holidays'), 'cohorts' => $terms, 'students' => $enrollments->map(fn ($e) => ['id' => $e->id, 'is_synthetic' => (bool) $e->is_synthetic, 'year_level' => $e->year_level,
            // Hours already certified at earlier placements (a student finishing remaining hours).
            'hours_done' => round(($readiness->lastMinutes[$e->id] ?? 0) / 60, 1), 'hours_required' => $e->programTerm->program->required_ojt_hours, 'name' => $e->student->user?->name ?? 'Archived student account', 'program_term_id' => $e->program_term_id, 'academic_eligibility_confirmed' => $e->academic_eligibility_confirmed === null ? null : (bool) $e->academic_eligibility_confirmed, 'reasons' => $reasons[$e->id], 'placement' => $placements->get($e->id), 'suitable_opportunity_id' => $suitable[$e->id][0] ?? null, 'suitable_opportunity_ids' => $suitable[$e->id] ?? [],
            // The batch has an in-campus training (BSCRIM): the coordinator approves those days from the student's row.
            'in_campus' => InCampusTraining::phase($e->programTerm) !== null, 'sex' => $e->student?->sex]), 'proposals' => $proposals,
            'opportunities' => SyntheticData::hide($request, Opportunity::whereIn('host_establishment_id', $hosts))->where('status', 'published')->whereNull('archived_at')
                // The in-campus training is required for everyone, so it is never a company to pick.
                ->whereDoesntHave('hostEstablishment', fn ($h) => $h->where('in_campus', true))->with('hostEstablishment:id,name,accepts_sex')->get(['id', 'title', 'host_establishment_id', 'academic_term_id'])
                ->map(fn (Opportunity $o) => ['id' => $o->id, 'title' => $o->title, 'host_establishment_id' => $o->host_establishment_id, 'academic_term_id' => $o->academic_term_id, 'host_name' => $o->hostEstablishment?->name, 'accepts_sex' => $o->hostEstablishment?->accepts_sex]),
            'supervisors' => SyntheticData::shared($request, User::where('role', Role::Supervisor))->where('status', 'active')->whereHas('hostEstablishments', fn ($q) => $q->whereIn('host_establishments.id', $hosts))->with('hostEstablishments:id')->get(['id', 'name'])]);
    }

    /**
     * Before a batch: the students of this program term who still need placement, and whether each one's saved
     * recommendations are current, missing, outdated, or impossible yet (no skills). Read-only.
     */
    public function recommendationStatus(Request $request, ProgramTerm $programTerm, CohortAllocation $allocation)
    {
        $allocation->authorize($request->user(), $programTerm);
        $students = $allocation->needingPlacement($programTerm);
        $fresh = RecommendationFreshness::forEnrollments($students);

        return response()->json(['data' => $students->map(fn ($e) => ['id' => $e->id, 'name' => $e->student->user?->name ?? 'Archived student account',
            'year_level' => $e->year_level] + $fresh[$e->id])->values()], headers: ['Cache-Control' => 'no-store']);
    }

    public function assess(Request $request, int $enrollment, CohortAllocation $allocation)
    {
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $allocation->authorize($request->user(), $student->programTerm);
        $data = $request->validate(['eligible' => ['required', 'boolean'], 'reason' => ['required', 'string', 'min:5', 'max:2000']]);
        DB::transaction(function () use ($request, $student, $data) {
            $student = StudentEnrollment::whereKey($student->id)->lockForUpdate()->firstOrFail();
            abort_unless($student->status->value === 'enrolled', 409, 'This enrollment is closed.');
            DB::table('student_enrollments')->where('id', $student->id)->update(['academic_eligibility_confirmed' => $data['eligible'], 'eligibility_confirmed_by' => $request->user()->id, 'eligibility_confirmed_at' => now(), 'eligibility_note' => $data['reason'], 'updated_at' => now()]);
            Audit::record($request->user(), 'enrollment.eligibility_assessed', $student, $data, $student->programTerm->program_id);
        });

        return response()->noContent();
    }

    public function generate(Request $request, ProgramTerm $programTerm, CohortAllocation $allocation)
    {
        return response()->json(['id' => $allocation->generate($request->user(), $programTerm)], 201);
    }

    /** Place a student by hand (no recommendations or batch needed); the usual approval checks apply. */
    public function place(Request $request, int $enrollment, CohortAllocation $allocation)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);

        return response()->json(['data' => $allocation->placeManually($request->user(), $student, $request->all())], 201);
    }

    public function decide(Request $request, int $item, CohortAllocation $allocation)
    {
        $data = $request->validate(['decision' => ['required', 'in:approve,reject'], 'reason' => ['required', 'string', 'min:5', 'max:2000'],
            'opportunity_id' => ['nullable', 'integer', 'exists:opportunities,id'], 'supervisor_id' => ['required_if:decision,approve', 'integer', 'exists:users,id'],
            'starts_on' => ['required_if:decision,approve', 'date_format:Y-m-d'], 'ends_on' => ['required_if:decision,approve', 'date_format:Y-m-d', 'after_or_equal:starts_on']]);

        return response()->json(['data' => $allocation->decide($request->user(), $item, $data)]);
    }
}
