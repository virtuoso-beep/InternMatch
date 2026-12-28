<?php

namespace App\Models;

use Database\Factories\RequirementTypeFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Fillable(['code', 'name', 'description', 'is_active', 'kind', 'coordinator_provided'])]
class RequirementType extends Model
{
    /** @use HasFactory<RequirementTypeFactory> */
    use HasFactory;

    /** Weekly Accomplishment Report: also met by the approved weekly reports of a finished internship. */
    public const WEEKLY_REPORT = 'dae-req-003';

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
            // The endorsement letter: uploaded once by the coordinator for a group, never by the student.
            'coordinator_provided' => 'boolean',
        ];
    }

    /** @return HasMany<ProgramTermRequirement, $this> */
    public function programTermRequirements(): HasMany
    {
        return $this->hasMany(ProgramTermRequirement::class);
    }
}
