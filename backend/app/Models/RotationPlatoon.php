<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** A platoon of a batch (ALPHA, BRAVO, ...); interns belong to one platoon through their enrollment. */
#[Fillable(['program_term_id', 'name', 'sort'])]
class RotationPlatoon extends Model
{
    protected function casts(): array
    {
        return ['sort' => 'integer'];
    }

    public function members(): HasMany
    {
        return $this->hasMany(StudentEnrollment::class);
    }
}
