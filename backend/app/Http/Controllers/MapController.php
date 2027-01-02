<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Services\Haversine;
use App\Services\HostAccess;
use App\Services\OpportunityEligibility;
use App\Services\PlacementAccess;
use App\Services\StudentAccess;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class MapController extends Controller
{
    public function __invoke(Request $request, OpportunityEligibility $eligibility)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Student, Role::Coordinator, Role::Dean, Role::Admin], true), 403);
        $data = $request->validate(['enrollment_id' => ['nullable', 'integer'], 'view' => ['nullable', Rule::in(['deployed', 'all'])]]);
        abort_if($user->role === Role::Dean && isset($data['enrollment_id']), 403);
        // Default view: only deployed (active) interns and the companies they are assigned to.
        // "all" shows every establishment in scope (and, for one student, the companies they can apply to).
        $view = $data['view'] ?? null;
        $deployed = $view !== 'all';
        if ($deployed && ! isset($data['enrollment_id']) && $user->role !== Role::Student) {
            return $this->deployed($request);
        }
        $enrollment = null;
        if (isset($data['enrollment_id'])) {
            $enrollment = StudentAccess::enrollments($user)->findOrFail($data['enrollment_id']);
        } elseif ($user->role === Role::Student) {
            $enrollment = StudentAccess::enrollments($user)->where('status', 'enrolled')->latest('id')->first();
        }
        $student = null;
        $eligibleOpportunities = [];
        if ($enrollment) {
            $profile = $enrollment->student->user?->profile;
            if ($profile?->latitude !== null && $profile?->longitude !== null) {
                $student = ['name' => $enrollment->student->user?->name ?? 'Archived student account', 'latitude' => (float) $profile->latitude, 'longitude' => (float) $profile->longitude];
            }
            $hostIds = [];
            foreach (Opportunity::where('academic_term_id', $enrollment->programTerm->academic_term_id)->whereHas('programs', fn ($q) => $q->whereKey($enrollment->programTerm->program_id))->get() as $opportunity) {
                if ($facts = $eligibility->inspect($enrollment, $opportunity)) {
                    $hostIds[] = $opportunity->host_establishment_id;
                    $eligibleOpportunities[$opportunity->host_establishment_id][] = ['id' => $opportunity->id, 'title' => $opportunity->title, 'available_slots' => $facts['capacity_remaining'], 'moa_expires_on' => $facts['moa_expires_on']];
                }
            }
            if ($enrollment->currentPlacement) {
                $hostIds[] = $enrollment->currentPlacement->host_establishment_id;
            }
            $active = $enrollment->currentPlacement?->status->value === 'active' ? $enrollment->currentPlacement : null;
            // One student: the deployed view is their own company. A student who is not deployed yet (and a coordinator
            // who picked a student without choosing a view) still sees the companies that student can apply to.
            $deployed = $view === 'deployed' || ($view === null && $user->role === Role::Student && $active !== null);
            if ($deployed) {
                $hostIds = $active ? [$active->host_establishment_id] : [];
                $eligibleOpportunities = [];
            }
            $hosts = HostEstablishment::whereIn('id', $hostIds);
        } elseif ($user->role === Role::Dean) {
            $hosts = HostEstablishment::whereHas('opportunities.programs', fn ($q) => $q->whereIn('programs.id', $user->programs()->select('programs.id')));
        } else {
            $hosts = HostAccess::query($user);
        }

        $deployed = $deployed && $enrollment !== null;
        if (! $enrollment) {
            $hosts = SyntheticData::shared($request, $hosts, 'host_establishments.is_synthetic');
        }

        return response()->json(['student' => $student, 'hosts' => $hosts->orderBy('name')->get()->map(function ($host) use ($student, $eligibleOpportunities, $enrollment) {
            $hasCoordinates = $host->latitude !== null && $host->longitude !== null;

            return ['id' => $host->id, 'name' => $host->name, 'city' => $host->city, 'latitude' => $hasCoordinates ? (float) $host->latitude : null, 'longitude' => $hasCoordinates ? (float) $host->longitude : null,
                'eligible_opportunities' => $eligibleOpportunities[$host->id] ?? [],
                'current_placement' => $enrollment?->currentPlacement?->host_establishment_id === $host->id,
                'distance_km' => $student && $hasCoordinates ? Haversine::kilometers($student['latitude'], $student['longitude'], (float) $host->latitude, (float) $host->longitude) : null];
        }), 'interns' => [], 'view' => $deployed ? 'deployed' : 'all', 'distance_kind' => 'straight_line'], headers: ['Cache-Control' => 'no-store']);
    }

    /**
     * Deployed interns (active placements in the user's scope) and their assigned companies, at the companies'
     * registered coordinates. Coordinators and admins also see each intern's saved home location and the
     * straight-line distance to the company; the Dean sees the companies and how many interns each has.
     */
    private function deployed(Request $request)
    {
        $user = $request->user();
        $placements = $user->role === Role::Dean
            ? Placement::query()->whereHas('studentEnrollment.programTerm', fn ($q) => $q->whereIn('program_id', $user->programs()->select('programs.id')))
            : PlacementAccess::query($user);
        $placements = SyntheticData::hide($request, $placements->where('status', 'active'), 'placements.is_synthetic')
            ->with(['studentEnrollment.student.user.profile', 'hostEstablishment'])->get()
            ->filter(fn ($placement) => $placement->hostEstablishment !== null);
        $homes = $user->role !== Role::Dean;
        $interns = $placements->map(function ($placement) use ($homes) {
            $host = $placement->hostEstablishment;
            $profile = $placement->studentEnrollment->student->user?->profile;
            $home = $homes && $profile?->latitude !== null && $profile?->longitude !== null ? [(float) $profile->latitude, (float) $profile->longitude] : null;
            $hostPoint = $host->latitude !== null && $host->longitude !== null ? [(float) $host->latitude, (float) $host->longitude] : null;

            return ['placement_id' => $placement->id, 'name' => $placement->studentEnrollment->student->user?->name ?? 'Archived student account',
                'host_id' => $host->id, 'latitude' => $home[0] ?? null, 'longitude' => $home[1] ?? null,
                'distance_km' => $home && $hostPoint ? Haversine::kilometers($home[0], $home[1], $hostPoint[0], $hostPoint[1]) : null];
        })->sortBy('name')->values();
        $counts = $interns->countBy('host_id');
        $hosts = $placements->pluck('hostEstablishment')->unique('id')->sortBy('name')->values()->map(fn ($host) => [
            'id' => $host->id, 'name' => $host->name, 'city' => $host->city,
            'latitude' => $host->latitude !== null && $host->longitude !== null ? (float) $host->latitude : null,
            'longitude' => $host->latitude !== null && $host->longitude !== null ? (float) $host->longitude : null,
            'eligible_opportunities' => [], 'current_placement' => false, 'distance_km' => null, 'interns_count' => $counts[$host->id] ?? 0,
        ]);

        return response()->json(['student' => null, 'hosts' => $hosts, 'interns' => $interns, 'view' => 'deployed', 'distance_kind' => 'straight_line'], headers: ['Cache-Control' => 'no-store']);
    }
}
