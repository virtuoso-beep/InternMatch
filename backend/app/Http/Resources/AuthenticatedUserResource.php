<?php

namespace App\Http\Resources;

use App\Enums\Permission;
use App\Models\Program;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Facades\DB;

/** @mixin User */
class AuthenticatedUserResource extends JsonResource
{
    public function withResponse(Request $request, JsonResponse $response): void
    {
        $response->header('Cache-Control', 'no-store');
    }

    /**
     * Transform the resource into an array.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        $programs = match ($this->role?->value) {
            'student' => Program::whereHas('programTerms.enrollments.student', fn ($query) => $query->where('user_id', $this->id))->orderByRaw(Program::DISPLAY_ORDER)->pluck('code')->all(),
            'coordinator', 'dean' => $this->programs()->orderByRaw(Program::DISPLAY_ORDER)->pluck('code')->all(),
            default => [],
        };

        // A supervisor can be linked to several companies; show which ones they supervise interns at.
        $companies = $this->role?->value === 'supervisor'
            ? $this->hostEstablishments()->whereNull('archived_at')->orderBy('name')->get(['host_establishments.id', 'name', 'city'])
                ->map(fn ($host) => ['id' => $host->id, 'name' => $host->name, 'city' => $host->city])->values()->all()
            : [];

        return [
            'id' => $this->id,
            'name' => $this->name,
            'email' => $this->email,
            'must_change_password' => (bool) $this->must_change_password,
            // Spec §17B: the current privacy notice version must be acknowledged before using the portal.
            'privacy_consent_required' => ! DB::table('privacy_consents')
                ->where('user_id', $this->id)->where('notice_version', config('privacy.version'))->exists(),
            'student_number' => $this->role?->value === 'student' ? $this->student?->student_number : null,
            'role' => $this->role?->value,
            'status' => $this->status->value,
            'program_codes' => $programs,
            'companies' => $companies,
            'program_label' => match ($this->role?->value) {
                'admin' => 'All programs',
                'supervisor' => match (count($companies)) {
                    0 => 'No company linked yet',
                    1 => $companies[0]['name'],
                    default => count($companies).' companies',
                },
                default => $programs ? implode(', ', $programs) : 'No program assigned',
            },
            'permissions' => array_values(array_map(
                fn (Permission $permission): string => $permission->value,
                array_filter(Permission::cases(), fn (Permission $permission): bool => $this->hasPermission($permission)),
            )),
        ];
    }
}
