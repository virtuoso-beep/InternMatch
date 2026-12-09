<?php

namespace App\Http\Resources;

use App\Enums\Role;
use App\Services\PreferredLocations;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class ProfileResource extends JsonResource
{
    /**
     * Transform the resource into an array.
     *
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'email' => $this->email,
            'role' => $this->role?->value,
            'contact_number' => $this->profile?->contact_number,
            'address' => $this->profile?->address,
            'bio' => $this->profile?->bio,
            'avatar_url' => $this->profile?->avatar_path ? '/api/v1/profile/photo?v='.substr(hash('sha256', $this->profile->avatar_path), 0, 16) : null,
            'preferred_internship_location' => $this->profile?->preferred_internship_location,
            // How far the student can travel (km from home; null = anywhere) and up to three preferred cities,
            // chosen from where their program's host establishments are.
            'preferred_distance_km' => $this->profile?->preferred_distance_km,
            'preferred_cities' => $this->profile?->preferred_cities ?? [],
            'location_options' => $this->role === Role::Student ? PreferredLocations::for($this->student) : [],
            'knowledge_areas' => $this->profile?->knowledge_areas,
            'latitude' => $this->profile?->latitude,
            'longitude' => $this->profile?->longitude,
            'notify_email' => $this->profile?->notify_email ?? true,
            'notify_digest' => $this->profile?->notify_digest ?? false,
            'student_number' => $this->student?->student_number,
            // Certificates such as TESDA NC II (the resume is a Requirement, not part of the profile).
            'certificates' => $this->role === Role::Student ? ($this->profile?->certificates ?? []) : [],
            'enrollments' => $this->student?->enrollments->map(fn ($enrollment): array => [
                'id' => $enrollment->id,
                'program' => $enrollment->programTerm->program->name,
                'term' => $enrollment->programTerm->academicTerm->name,
                'year_level' => $enrollment->year_level,
                'status' => $enrollment->status->value,
            ])->values()->all() ?? [],
        ];
    }

    public function withResponse(Request $request, JsonResponse $response): void
    {
        $response->header('Cache-Control', 'no-store');
    }
}
