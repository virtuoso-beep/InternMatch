<?php

namespace App\Models;

use Database\Factories\ProgramFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Fillable(['code', 'name', 'cluster', 'required_ojt_hours', 'internship_term', 'evaluation_rubric_id', 'is_active'])]
class Program extends Model
{
    /** The order programs are always listed in (not alphabetical): BSA, BSCRIM, BSIT, then any other program. */
    public const DISPLAY_ORDER = "CASE programs.code WHEN 'BSA' THEN 1 WHEN 'BSCRIM' THEN 2 WHEN 'BSIT' THEN 3 ELSE 9 END, programs.code";

    /** @use HasFactory<ProgramFactory> */
    use HasFactory;

    protected function casts(): array
    {
        return [
            'is_active' => 'boolean',
            'required_ojt_hours' => 'integer',
        ];
    }

    /** The program's current evaluation rubric version. */
    public function evaluationRubric(): BelongsTo
    {
        return $this->belongsTo(EvaluationRubric::class);
    }

    public function competencies(): BelongsToMany
    {
        return $this->belongsToMany(Competency::class, 'program_competencies')->withTimestamps();
    }

    public function coordinators(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'coordinator_program')->withTimestamps()
            ->withPivot(['assigned_at', 'removed_at'])->wherePivotNull('removed_at');
    }

    /** @return HasMany<ProgramTerm, $this> */
    public function programTerms(): HasMany
    {
        return $this->hasMany(ProgramTerm::class);
    }

    /** @return BelongsToMany<Moa, $this> */
    public function moas(): BelongsToMany
    {
        return $this->belongsToMany(Moa::class, 'moa_program')->withTimestamps();
    }

    /** @return BelongsToMany<Opportunity, $this> */
    public function opportunities(): BelongsToMany
    {
        return $this->belongsToMany(Opportunity::class, 'opportunity_program')->withTimestamps();
    }
}
