<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** A company a student proposes for their internship; reviewed by the program's coordinator. */
#[Fillable(['student_enrollment_id', 'company_name', 'address', 'city', 'contact_name', 'contact_email', 'contact_phone',
    'role_description', 'how_found', 'attachment_disk', 'attachment_path', 'attachment_name', 'status', 'coordinator_note',
    'reviewed_by', 'reviewed_at', 'host_establishment_id'])]
#[Hidden(['attachment_disk', 'attachment_path'])]
class InternshipPlaceProposal extends Model
{
    public const OPEN = ['submitted', 'needs_info'];

    protected function casts(): array
    {
        return ['reviewed_at' => 'datetime'];
    }

    /** @return BelongsTo<StudentEnrollment, $this> */
    public function studentEnrollment(): BelongsTo
    {
        return $this->belongsTo(StudentEnrollment::class);
    }

    /** @return BelongsTo<HostEstablishment, $this> */
    public function hostEstablishment(): BelongsTo
    {
        return $this->belongsTo(HostEstablishment::class);
    }

    /** @return BelongsTo<User, $this> */
    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }
}
