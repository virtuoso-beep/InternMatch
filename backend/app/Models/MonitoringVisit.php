<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['placement_id', 'kind', 'held_on', 'mode', 'notes', 'recorded_by', 'is_synthetic'])]
class MonitoringVisit extends Model
{
    protected function casts(): array
    {
        return ['held_on' => 'immutable_date', 'is_synthetic' => 'boolean'];
    }

    /** @return BelongsTo<Placement, $this> */
    public function placement(): BelongsTo
    {
        return $this->belongsTo(Placement::class);
    }

    /** @return BelongsTo<User, $this> */
    public function recorder(): BelongsTo
    {
        return $this->belongsTo(User::class, 'recorded_by');
    }
}
