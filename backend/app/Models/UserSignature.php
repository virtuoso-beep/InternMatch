<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One saved signature version. The image itself is never a model attribute: see App\Services\Signatures. */
#[Fillable(['user_id', 'path', 'sha256', 'replaced_at'])]
#[Hidden(['path', 'sha256'])]
class UserSignature extends Model
{
    protected function casts(): array
    {
        return ['replaced_at' => 'immutable_datetime'];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
