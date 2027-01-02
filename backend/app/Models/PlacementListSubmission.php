<?php

namespace App\Models;

use App\Enums\PlacementListStatus;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['program_id', 'academic_term_id', 'version', 'disk', 'file_path', 'original_filename', 'mime_type', 'file_size',
    'student_count', 'items', 'changes', 'checks', 'coordinator_notes', 'status', 'submitted_by', 'submitted_at', 'reviewed_by', 'reviewed_at', 'reviewer_signature_id', 'dean_remarks', 'is_synthetic'])]
class PlacementListSubmission extends Model
{
    protected function casts(): array
    {
        return ['status' => PlacementListStatus::class, 'submitted_at' => 'immutable_datetime', 'reviewed_at' => 'immutable_datetime',
            'is_synthetic' => 'boolean', 'version' => 'integer', 'reviewer_signature_id' => 'integer', 'file_size' => 'integer',
            'student_count' => 'integer', 'items' => 'array', 'changes' => 'array', 'checks' => 'array'];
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

    /** Every column except the student rows, which can be long: for lists of lists. */
    public function scopeWithoutRows(Builder $query): Builder
    {
        return $query->select(array_map(fn ($c) => 'placement_list_submissions.'.$c, ['id', 'created_at', 'updated_at', ...array_diff($this->getFillable(), ['items', 'checks'])]));
    }

    /** Sent as a file only, before the student rows were kept: it stands for the whole batch. */
    public function isFileOnly(): bool
    {
        return $this->student_count === null;
    }

    /** The approved list that counts now: the newest approved version. */
    public static function approvedFor(int $programId, int $academicTermId, bool $test): ?self
    {
        return self::query()->where('program_id', $programId)->where('academic_term_id', $academicTermId)->where('is_synthetic', $test)
            ->where('status', PlacementListStatus::Approved)->orderByDesc('version')->first();
    }
}
