<?php

namespace App\Models;

use App\Enums\PlacementListStatus;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['program_id', 'academic_term_id', 'version', 'disk', 'file_path', 'original_filename', 'mime_type', 'file_size',
    'coordinator_notes', 'status', 'submitted_by', 'submitted_at', 'reviewed_by', 'reviewed_at', 'reviewer_signature_id', 'dean_remarks', 'is_synthetic'])]
class PlacementListSubmission extends Model
{
    protected function casts(): array
    {
        return ['status' => PlacementListStatus::class, 'submitted_at' => 'immutable_datetime', 'reviewed_at' => 'immutable_datetime',
            'is_synthetic' => 'boolean', 'version' => 'integer', 'reviewer_signature_id' => 'integer', 'file_size' => 'integer'];
    }

    /** @return BelongsTo<Program, $this> */
    public function program(): BelongsTo
    {
        return $this->belongsTo(Program::class);
    }

    /** @return BelongsTo<AcademicTerm, $this> */
    public function academicTerm(): BelongsTo
    {
        return $this->belongsTo(AcademicTerm::class);
    }

    /** @return BelongsTo<User, $this> */
    public function submitter(): BelongsTo
    {
        return $this->belongsTo(User::class, 'submitted_by');
    }

    /** @return BelongsTo<User, $this> */
    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }

    /** Deployment can start for this program and batch: the dean approved its final placement list. */
    public static function approvedFor(int $programId, int $academicTermId): bool
    {
        return self::query()->where('program_id', $programId)->where('academic_term_id', $academicTermId)
            ->where('status', PlacementListStatus::Approved)->exists();
    }
}
