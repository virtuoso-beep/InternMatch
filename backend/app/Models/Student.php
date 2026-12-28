<?php

namespace App\Models;

use Database\Factories\StudentFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Collection;

#[Fillable(['user_id', 'student_number'])]
class Student extends Model
{
    /** @use HasFactory<StudentFactory> */
    use HasFactory;

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return HasMany<StudentEnrollment, $this> */
    public function enrollments(): HasMany
    {
        return $this->hasMany(StudentEnrollment::class);
    }

    /** @return HasMany<StudentCompetency, $this> */
    /**
     * The student's skill levels keyed by Competency::nameKey(). Skills are compared by name because the same skill
     * can be on record twice (practice data and real data keep their own copies).
     *
     * @return Collection<string, int|null>
     */
    public function skillLevels(): Collection
    {
        return $this->studentCompetencies()->with('competency')->get()->filter(fn ($skill) => $skill->competency)
            ->groupBy(fn ($skill) => Competency::nameKey($skill->competency->name))->map(fn ($copies) => $copies->max('level'));
    }

    public function studentCompetencies(): HasMany
    {
        return $this->hasMany(StudentCompetency::class);
    }
}
