<?php

namespace App\Models;

use Database\Factories\EvaluationRubricFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Fillable(['code', 'version', 'name', 'is_active'])]
class EvaluationRubric extends Model
{
    /** @use HasFactory<EvaluationRubricFactory> */
    use HasFactory;

    /** Official UM form: Individual Practicum Evaluation, filled in by the HTE supervisor. */
    public const STUDENT_FORM = 'F-13050-010';

    /** Official UM form: Host Training Establishment (HTE) Evaluation, filled in by the student (and coordinator). */
    public const HTE_FORM = 'F-13050-026';

    /** The evaluation period used for the student's HTE evaluation (one per placement). */
    public const HTE_PERIOD = 'HTE evaluation';

    /** The coordinator's own HTE evaluation of a company (F-13050-026 is "By Students & Coordinator"). */
    public const HTE_COORDINATOR_PERIOD = 'HTE evaluation (coordinator)';

    /** Any evaluation of the company (by the intern or the coordinator), never a rating of the intern. */
    public static function isHtePeriod(?string $period): bool
    {
        return str_starts_with((string) $period, self::HTE_PERIOD);
    }

    protected function casts(): array
    {
        return [
            'version' => 'integer',
            'is_active' => 'boolean',
        ];
    }

    /** @return HasMany<EvaluationCriterion, $this> */
    public function criteria(): HasMany
    {
        return $this->hasMany(EvaluationCriterion::class)->orderBy('sort_order')->orderBy('id');
    }

    /** @return HasMany<Evaluation, $this> */
    public function evaluations(): HasMany
    {
        return $this->hasMany(Evaluation::class);
    }
}
