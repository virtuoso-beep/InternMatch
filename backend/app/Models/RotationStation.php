<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** A rotation station of a batch: short code (TCJ) and an editable full name. */
#[Fillable(['program_term_id', 'code', 'name', 'note', 'locations', 'sort'])]
class RotationStation extends Model
{
    protected function casts(): array
    {
        return ['sort' => 'integer', 'locations' => 'array'];
    }

    public function assignments(): HasMany
    {
        return $this->hasMany(RotationAssignment::class);
    }
}
