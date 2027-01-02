<?php

namespace App\Models;

use App\Services\TestTwin;
use App\Support\AcademicCalendar;
use Database\Factories\AcademicTermFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Fillable(['code', 'academic_year', 'name', 'starts_on', 'ends_on', 'is_active'])]
class AcademicTerm extends Model
{
    protected static function booted(): void
    {
        // A real semester's changes follow into its test twin (never the other way).
        static::updated(fn (AcademicTerm $term) => TestTwin::semesterChanged($term));
    }

    /** @use HasFactory<AcademicTermFactory> */
    use HasFactory;

    protected function casts(): array
    {
        return [
            'starts_on' => 'immutable_date',
            'ends_on' => 'immutable_date',
            'is_active' => 'boolean',
            'dates_approximate' => 'boolean',
            'archived_at' => 'immutable_datetime',
        ];
    }

    /** Every term the app sends carries its full name with dates, for dropdowns: "AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026". */
    protected $appends = ['label_with_dates'];

    protected function labelWithDates(): Attribute
    {
        return Attribute::get(fn () => AcademicCalendar::label($this, true));
    }

    /** @return HasMany<ProgramTerm, $this> */
    public function programTerms(): HasMany
    {
        return $this->hasMany(ProgramTerm::class);
    }

    /** @return HasMany<Opportunity, $this> */
    public function opportunities(): HasMany
    {
        return $this->hasMany(Opportunity::class);
    }
}
