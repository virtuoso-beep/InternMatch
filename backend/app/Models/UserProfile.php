<?php

namespace App\Models;

use Database\Factories\UserProfileFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['user_id', 'contact_number', 'address', 'latitude', 'longitude', 'bio', 'preferred_internship_location', 'preferred_distance_km', 'preferred_cities', 'knowledge_areas', 'avatar_disk', 'avatar_path', 'notify_email', 'notify_digest'])]
#[Hidden(['resume_path'])]
class UserProfile extends Model
{
    /** @use HasFactory<UserProfileFactory> */
    use HasFactory;

    protected function casts(): array
    {
        return [
            'latitude' => 'decimal:7',
            'longitude' => 'decimal:7',
            'notify_email' => 'boolean',
            'certificates' => 'array',
            'resume_uploaded_at' => 'immutable_datetime',
            'notify_digest' => 'boolean',
            'preferred_distance_km' => 'integer',
            'preferred_cities' => 'array',
        ];
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
