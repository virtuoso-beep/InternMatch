<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['student_enrollment_id', 'work_date', 'minutes', 'activity'])]
class InCampusLog extends Model
{
    protected function casts(): array
    {
        return ['work_date' => 'immutable_date', 'minutes' => 'integer', 'reviewed_at' => 'immutable_datetime', 'is_synthetic' => 'boolean'];
    }

    public function studentEnrollment(): BelongsTo
    {
        return $this->belongsTo(StudentEnrollment::class);
    }

    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }
}
