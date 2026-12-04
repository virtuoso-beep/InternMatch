<?php

namespace App\Policies;

use App\Enums\EvaluationStatus;
use App\Enums\Permission;
use App\Enums\Role;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\Placement;
use App\Models\User;

class EvaluationPolicy
{
    public function view(User $user, Evaluation $evaluation): bool
    {
        return (new PlacementPolicy)->view($user, $evaluation->placement)
            && ($evaluation->status === EvaluationStatus::Submitted || $evaluation->evaluator_id === $user->id)
            && ! ($user->role === Role::Supervisor && EvaluationRubric::isHtePeriod($evaluation->period));
    }

    public function create(User $user, Placement $placement): bool
    {
        return $user->hasPermission(Permission::SubmitEvaluations)
            && (new PlacementPolicy)->monitor($user, $placement);
    }

    /** The intern rates their own company with the official HTE evaluation form (F-13050-026). */
    public function evaluateHost(User $user, Placement $placement): bool
    {
        return $user->role === Role::Student
            && $placement->studentEnrollment?->student?->user_id === $user->id;
    }

    public function update(User $user, Evaluation $evaluation): bool
    {
        $allowed = $evaluation->evaluationRubric?->code === EvaluationRubric::HTE_FORM
            ? $this->evaluateHost($user, $evaluation->placement)
            : $this->create($user, $evaluation->placement);

        return $evaluation->status === EvaluationStatus::Draft
            && $evaluation->evaluator_id === $user->id
            && $allowed;
    }

    public function submit(User $user, Evaluation $evaluation): bool
    {
        return $this->update($user, $evaluation);
    }
}
