<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One intern's attendance at one Monday formation (BSCRIM). */
#[Fillable(['student_enrollment_id', 'held_on', 'status', 'note', 'recorded_by', 'is_synthetic'])]
class FormationAttendance extends Model
{
    public const STATUSES = ['present', 'late', 'absent', 'excused'];

    protected function casts(): array
    {
        return ['held_on' => 'date', 'is_synthetic' => 'boolean'];
    }

    public function studentEnrollment(): BelongsTo
    {
        return $this->belongsTo(StudentEnrollment::class);
    }
}
