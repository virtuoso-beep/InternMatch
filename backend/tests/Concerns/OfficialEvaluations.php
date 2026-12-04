<?php

namespace Tests\Concerns;

use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\Placement;

/** Both evaluations a completed internship needs: the supervisor's and the intern's HTE evaluation (F-13050-026). */
trait OfficialEvaluations
{
    protected function submitOfficialEvaluations(Placement $placement): void
    {
        Evaluation::factory()->create(['placement_id' => $placement->id, 'evaluator_id' => $placement->supervisor_id ?? $placement->studentEnrollment->student->user_id,
            'period' => 'Final', 'status' => 'submitted', 'submitted_at' => now()]);
        Evaluation::factory()->create(['placement_id' => $placement->id, 'evaluator_id' => $placement->studentEnrollment->student->user_id,
            'evaluation_rubric_id' => EvaluationRubric::where('code', EvaluationRubric::HTE_FORM)->value('id'),
            'period' => EvaluationRubric::HTE_PERIOD, 'status' => 'submitted', 'submitted_at' => now()]);
    }
}
