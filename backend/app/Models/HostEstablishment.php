<?php

namespace App\Models;

use App\Support\PersonName;
use Database\Factories\HostEstablishmentFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Fillable(['code', 'name', 'industry', 'address', 'city', 'latitude', 'longitude', 'contact_name', 'contact_email', 'contact_number', 'description', 'is_active', 'in_campus', 'accepts_sex'])]
class HostEstablishment extends Model
{
    /** @use HasFactory<HostEstablishmentFactory> */
    use HasFactory;

    /** People's names in title case, when saved and when shown ("rhea palomo omega" -> "Rhea Palomo Omega"). */
    protected function contactName(): Attribute
    {
        return Attribute::make(get: fn (?string $value) => PersonName::format($value), set: fn (?string $value) => PersonName::format($value));
    }

    protected function casts(): array
    {
        return [
            'latitude' => 'decimal:7',
            'longitude' => 'decimal:7',
            'is_active' => 'boolean',
            'in_campus' => 'boolean',
            'archived_at' => 'immutable_datetime',
        ];
    }

    /** @return BelongsToMany<User, $this> */
    public function supervisors(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'host_establishment_user')->withTimestamps();
    }

    /** @return HasMany<Moa, $this> */
    public function moas(): HasMany
    {
        return $this->hasMany(Moa::class);
    }

    /** @return HasMany<Opportunity, $this> */
    public function opportunities(): HasMany
    {
        return $this->hasMany(Opportunity::class);
    }

    /** @return HasMany<Placement, $this> */
    public function placements(): HasMany
    {
        return $this->hasMany(Placement::class);
    }
}
