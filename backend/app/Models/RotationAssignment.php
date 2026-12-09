<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Where one platoon is during one rotation week. A station with no platoon that week is Vacant. */
#[Fillable(['program_term_id', 'cycle', 'week_starts_on', 'rotation_platoon_id', 'rotation_station_id'])]
class RotationAssignment extends Model
{
    protected function casts(): array
    {
        return ['week_starts_on' => 'date', 'cycle' => 'integer'];
    }

    public function station(): BelongsTo
    {
        return $this->belongsTo(RotationStation::class, 'rotation_station_id');
    }

    public function platoon(): BelongsTo
    {
        return $this->belongsTo(RotationPlatoon::class, 'rotation_platoon_id');
    }
}
