<?php

namespace App\Services;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\Recommendation;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PortalNotification;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

class CohortAllocation
{
    public function __construct(private PlacementReadiness $readiness, private OpportunityEligibility $eligibility) {}

    public function authorize(User $actor, ProgramTerm $term): void
    {
        abort_unless($actor->role === Role::Coordinator && $actor->hasPermission(Permission::DecidePlacements) && $actor->isAssignedToProgramTerm($term->id), 403);
    }

    /**
     * Students of a program term who still need a placement: enrolled, no pending, approved, active or completed
     * placement, and the program's required hours not already certified. Includes students whose earlier
     * placement ended incomplete. Ordered by year level (highest first), then name.
     *
     * @return Collection<int, StudentEnrollment>
     */
    public function needingPlacement(ProgramTerm $term): Collection
    {
        $enrollments = StudentEnrollment::where('program_term_id', $term->id)->where('status', 'enrolled')
            ->whereDoesntHave('placements', fn ($q) => $q->whereIn('status', ['pending', 'approved', 'active', 'completed']))
            ->with(['student.user' => fn ($q) => $q->withTrashed(), 'programTerm.program'])->orderBy('id')->get();
        $required = (int) $term->program->required_ojt_hours * 60;
        $done = PlacementReadiness::certifiedMinutes($enrollments->modelKeys());

        return $enrollments->filter(fn ($e) => ! $required || ($done[$e->id] ?? 0) < $required)
            ->sortBy([['year_level', 'desc'], fn ($a, $b) => strcasecmp($a->student->user?->name ?? '', $b->student->user?->name ?? '')])->values();
    }

    public function generate(User $actor, ProgramTerm $term): int
    {
        $this->authorize($actor, $term);

        return DB::transaction(function () use ($actor, $term) {
            ProgramTerm::whereKey($term->id)->lockForUpdate()->firstOrFail();
            // Only students who still need placement; anyone placed, finished or done with their hours is not
            // part of a new batch (their earlier entries stay in History).
            $enrollments = $this->needingPlacement($term);
            $choices = [];
            $reasons = [];
            $selected = [];
            $hostReserved = [];
            $opportunityReserved = [];
            $readiness = $this->readiness->reasonsForMany($enrollments);
            // The newest judgment of a student and opportunity still counts after the list is generated again.
            $judged = DB::table('placement_judgments as j')->join('recommendations as r', 'r.id', '=', 'j.recommendation_id')
                ->whereIn('j.id', RecommendationReview::latestJudgmentIds($enrollments->modelKeys())->pluck('id'))
                ->get(['r.student_enrollment_id', 'r.opportunity_id', 'j.judgment'])
                ->mapWithKeys(fn ($j) => [$j->student_enrollment_id.'-'.$j->opportunity_id => $j->judgment]);
            foreach ($enrollments as $enrollment) {
                $reasons[$enrollment->id] = $readiness[$enrollment->id];
                if ($reasons[$enrollment->id]) {
                    continue;
                }
                $generation = DB::table('recommendation_generations')->where('student_enrollment_id', $enrollment->id)->orderByDesc('id')->value('generation_id');
                if (! $generation) {
                    $reasons[$enrollment->id][] = 'Generate current recommendations first.';

                    continue;
                }
                foreach (Recommendation::where('student_enrollment_id', $enrollment->id)->where('generation_id', $generation)->get() as $recommendation) {
                    if (($judged[$enrollment->id.'-'.$recommendation->opportunity_id] ?? 'suitable') !== 'suitable') {
                        continue;
                    }
                    $opportunity = Opportunity::find($recommendation->opportunity_id);
                    $facts = $opportunity ? $this->eligibility->inspect($enrollment, $opportunity) : null;
                    if ($facts) {
                        $choices[] = compact('enrollment', 'recommendation', 'opportunity', 'facts');
                    }
                }
            }
            // Deterministic feasible greedy fallback; this does not claim a globally optimal assignment or trained ML.
            usort($choices, fn ($a, $b) => ($b['recommendation']->similarity_score <=> $a['recommendation']->similarity_score)
                ?: (($a['recommendation']->distance_km ?? INF) <=> ($b['recommendation']->distance_km ?? INF))
                ?: ($a['enrollment']->id <=> $b['enrollment']->id) ?: ($a['opportunity']->id <=> $b['opportunity']->id));
            foreach ($choices as $choice) {
                ['enrollment' => $e, 'opportunity' => $o, 'facts' => $facts] = $choice;
                if (isset($selected[$e->id]) || ($hostReserved[$o->host_establishment_id] ?? 0) >= $facts['host_capacity_remaining'] || ($opportunityReserved[$o->id] ?? 0) >= $facts['opportunity_capacity_remaining']) {
                    continue;
                }
                $selected[$e->id] = $choice;
                $hostReserved[$o->host_establishment_id] = ($hostReserved[$o->host_establishment_id] ?? 0) + 1;
                $opportunityReserved[$o->id] = ($opportunityReserved[$o->id] ?? 0) + 1;
            }
            $id = DB::table('placement_proposals')->insertGetId(['program_term_id' => $term->id, 'created_by' => $actor->id, 'status' => 'under_review', 'constraints_snapshot' => json_encode(['method' => 'cosine_desc_distance_asc_greedy_v1', 'constraints' => ['academic eligibility', 'approved pre-deployment requirements', 'program and term', 'active MOA', 'host/program and opportunity/program capacity', 'approved suitability judgments when available'], 'automatic_finalization' => false]), 'created_at' => now(), 'updated_at' => now()]);
            foreach ($enrollments as $enrollment) {
                $choice = $selected[$enrollment->id] ?? null;
                DB::table('placement_proposal_items')->insert(['placement_proposal_id' => $id, 'program_term_id' => $term->id, 'student_enrollment_id' => $enrollment->id, 'recommendation_id' => $choice['recommendation']->id ?? null, 'opportunity_id' => $choice['opportunity']->id ?? null, 'reason' => $choice ? 'Feasible recommendation selected; coordinator decision required.' : implode(' ', $reasons[$enrollment->id] ?: ['No eligible recommendation with remaining cohort capacity.']), 'created_at' => now(), 'updated_at' => now()]);
            }
            Audit::record($actor, 'allocation.generated', $term, ['proposal_id' => $id, 'assigned' => count($selected), 'unassigned' => $enrollments->count() - count($selected)], $term->program_id);

            return $id;
        }, 3);
    }

    /**
     * The coordinator places a student without recommendations or a batch. It is recorded as a one-student
     * proposal marked "manual" and approved through decide(), so every usual check applies (readiness,
     * program, term, slots, MOA dates, supervisor at the host). If any check fails nothing is saved.
     */
    public function placeManually(User $actor, StudentEnrollment $enrollment, array $data): Placement
    {
        $term = $enrollment->programTerm;
        $this->authorize($actor, $term);
        $data = Validator::make($data, [
            'opportunity_id' => ['required', 'integer', 'exists:opportunities,id'],
            'supervisor_id' => ['required', 'integer', 'exists:users,id'],
            'starts_on' => ['required', 'date_format:Y-m-d'],
            'ends_on' => ['required', 'date_format:Y-m-d', 'after_or_equal:starts_on'],
            'reason' => ['required', 'string', 'min:5', 'max:2000'],
        ])->validate();

        return DB::transaction(function () use ($actor, $enrollment, $term, $data) {
            $proposal = DB::table('placement_proposals')->insertGetId(['program_term_id' => $term->id, 'created_by' => $actor->id, 'status' => 'under_review',
                'constraints_snapshot' => json_encode(['source' => 'manual', 'method' => 'coordinator_manual_v1', 'automatic_finalization' => false]), 'created_at' => now(), 'updated_at' => now()]);
            $item = DB::table('placement_proposal_items')->insertGetId(['placement_proposal_id' => $proposal, 'program_term_id' => $term->id, 'student_enrollment_id' => $enrollment->id,
                'opportunity_id' => $data['opportunity_id'], 'reason' => 'Placed manually by the coordinator.', 'created_at' => now(), 'updated_at' => now()]);

            return $this->decide($actor, $item, $data + ['decision' => 'approve']);
        }, 3);
    }

    public function decide(User $actor, int $itemId, array $data): ?Placement
    {
        $item = DB::table('placement_proposal_items')->find($itemId);
        abort_unless($item, 404);
        $term = ProgramTerm::findOrFail($item->program_term_id);
        $this->authorize($actor, $term);
        abort_if(DB::table('placement_proposal_items')->where('student_enrollment_id', $item->student_enrollment_id)
            ->where('program_term_id', $item->program_term_id)->where('id', '>', $item->id)->exists(), 409,
            'A newer batch replaced this suggestion. Decide the student from the current list.');

        $data = Validator::make($data, [
            'decision' => ['required', 'in:approve,reject'], 'reason' => ['required', 'string', 'min:5', 'max:2000'],
            'opportunity_id' => ['nullable', 'integer', 'exists:opportunities,id'],
            'supervisor_id' => ['required_if:decision,approve', 'nullable', 'integer', 'exists:users,id'],
            'starts_on' => ['required_if:decision,approve', 'nullable', 'date_format:Y-m-d'],
            'ends_on' => ['required_if:decision,approve', 'nullable', 'date_format:Y-m-d', 'after_or_equal:starts_on'],
        ])->validate();

        return DB::transaction(function () use ($actor, $itemId, $term, $data) {
            ProgramTerm::whereKey($term->id)->lockForUpdate()->firstOrFail();
            $item = DB::table('placement_proposal_items')->where('id', $itemId)->lockForUpdate()->first();
            if ($item->review_status !== 'pending') {
                // First save wins (spec §2): tell the second coordinator who decided and when.
                $by = $item->reviewed_by ? (User::withTrashed()->find($item->reviewed_by)?->name ?? 'another coordinator') : 'another coordinator';
                $when = $item->reviewed_at ? Carbon::parse($item->reviewed_at)->timezone('Asia/Manila')->format('M j, Y g:i A') : null;
                abort(409, 'This case was already decided by '.$by.($when ? ', '.$when : '').'.');
            }
            $enrollment = StudentEnrollment::whereKey($item->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $imported = Placement::where('placement_proposal_item_id', $item->id)->where('status', 'pending')->lockForUpdate()->first();
            $placement = null;
            if ($data['decision'] === 'approve') {
                $reasons = $this->readiness->reasons($enrollment, $imported?->id);
                abort_if($reasons !== [], 422, implode(' ', $reasons));
                $opportunity = Opportunity::findOrFail($data['opportunity_id'] ?? $item->opportunity_id);
                HostEstablishment::whereKey($opportunity->host_establishment_id)->lockForUpdate()->firstOrFail();
                $opportunity = Opportunity::whereKey($opportunity->id)->lockForUpdate()->firstOrFail();
                // Say plainly when the company does not accept the student's sex.
                $mismatch = OpportunityEligibility::sexMismatch($enrollment, $opportunity->hostEstablishment);
                abort_if($mismatch !== null, 422, $mismatch.' Choose another company.');
                $facts = $this->eligibility->inspect($enrollment, $opportunity, $imported?->id);
                abort_unless($facts, 422, 'Opportunity capacity, program, term or agreement eligibility changed.');
                abort_if($data['ends_on'] > $facts['moa_expires_on'], 422, 'The Memorandum of Agreement must cover the entire placement period.');
                abort_if($data['starts_on'] < $facts['moa_effective_on'], 422, 'Placement starts before the Memorandum of Agreement takes effect.');
                abort_if($opportunity->starts_on && $data['starts_on'] < $opportunity->starts_on->toDateString(), 422, 'Placement starts before the opportunity period.');
                abort_if($opportunity->ends_on && $data['ends_on'] > $opportunity->ends_on->toDateString(), 422, 'Placement ends after the opportunity period.');
                $supervisor = User::findOrFail($data['supervisor_id']);
                abort_unless($supervisor->role === Role::Supervisor && $supervisor->status->value === 'active' && $supervisor->isAssignedToHost($opportunity->host_establishment_id), 422, 'Select an active supervisor assigned to this host.');
                $placement = $imported ?? new Placement;
                $placement->fill(['student_enrollment_id' => $enrollment->id, 'host_establishment_id' => $opportunity->host_establishment_id, 'opportunity_id' => $opportunity->id, 'moa_id' => $facts['moa_id'], 'supervisor_id' => $supervisor->id, 'status' => 'approved', 'starts_on' => $data['starts_on'], 'ends_on' => $data['ends_on'], 'placement_proposal_item_id' => $item->id])->save();
                $placement->decisions()->create(['decided_by' => $actor->id, 'decision' => 'approve', 'from_opportunity_id' => $item->opportunity_id, 'to_opportunity_id' => $opportunity->id, 'reason' => $data['reason'], 'decided_at' => now()]);
                $enrollment->student->user->notify(new PortalNotification('Placement approved', 'Your coordinator approved your placement at '.$opportunity->hostEstablishment->name.'.', ['url' => '/student/internship'], (bool) $enrollment->is_synthetic));
                $supervisor->notify(new PortalNotification('Intern assigned', $enrollment->student->user->name.' was assigned to you at '.$opportunity->hostEstablishment->name.'.', ['url' => '/supervisor/interns'], (bool) $enrollment->is_synthetic));
            }
            if ($imported && ! $placement) {
                $imported->update(['status' => 'rejected']);
            }
            DB::table('placement_proposal_items')->where('id', $itemId)->update(['review_status' => $placement ? 'approved' : 'rejected', 'review_reason' => $data['reason'], 'reviewed_by' => $actor->id, 'reviewed_at' => now(), 'updated_at' => now()]);
            $items = DB::table('placement_proposal_items')->where('placement_proposal_id', $item->placement_proposal_id);
            if (! (clone $items)->where('review_status', 'pending')->exists()) {
                DB::table('placement_proposals')->where('id', $item->placement_proposal_id)->update(['status' => (clone $items)->where('review_status', 'approved')->exists() ? 'approved' : 'rejected', 'updated_at' => now()]);
            }
            Audit::record($actor, 'allocation.'.$data['decision'], $enrollment, ['proposal_item_id' => $itemId, 'placement_id' => $placement?->id, 'reason' => $data['reason'], 'selected_opportunity_id' => $placement?->opportunity_id], $term->program_id);

            return $placement;
        }, 3);
    }
}
