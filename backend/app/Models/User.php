<?php

namespace App\Models;

use App\Enums\AccountStatus;
use App\Enums\Permission;
use App\Enums\Role;
// use Illuminate\Contracts\Auth\MustVerifyEmail;
use App\Notifications\PasswordResetLink;
use App\Support\PersonName;
use Database\Factories\UserFactory;
use Filament\Models\Contracts\FilamentUser;
use Filament\Models\Contracts\HasName;
use Filament\Panel;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

#[Fillable(['name', 'email', 'password'])]
#[Hidden(['password', 'remember_token'])]
class User extends Authenticatable implements FilamentUser, HasName
{
    public function getFilamentName(): string
    {
        return $this->name.' · All programs';
    }

    /** @use HasFactory<UserFactory> */
    use HasFactory, \Illuminate\Database\Eloquent\SoftDeletes, Notifiable;

    /** Password reset e-mail links to the portal's reset page (PasswordResetController). */
    public function sendPasswordResetNotification($token): void
    {
        $url = config('internmatch.portal_url').'/reset-password?token='.urlencode($token).'&email='.urlencode((string) $this->email)
            .($this->is_synthetic ? '&test=1' : '');
        $this->notify(new PasswordResetLink($url, (int) config('auth.passwords.users.expire', 60)));
    }

    /** Reset tokens are kept per world, so a test account and a real account with the same e-mail never share one. */
    public function getEmailForPasswordReset(): string
    {
        return ($this->is_synthetic ? 'test:' : '').$this->email;
    }

    public function canAccessPanel(Panel $panel): bool
    {
        return $panel->getId() === 'manage'
            && $this->status === AccountStatus::Active
            && $this->role === Role::Admin;
    }

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    /** People's names in title case, when saved and when shown ("rhea palomo omega" -> "Rhea Palomo Omega"). */
    protected function name(): Attribute
    {
        return Attribute::make(get: fn (?string $value) => PersonName::format($value), set: fn (?string $value) => PersonName::format($value));
    }

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'must_change_password' => 'boolean',
            'role' => Role::class,
            'status' => AccountStatus::class,
        ];
    }

    public function hasPermission(Permission $permission): bool
    {
        return $this->status === AccountStatus::Active && ($this->role?->allows($permission) ?? false);
    }

    public function isAssignedToProgramTerm(int $programTermId): bool
    {
        return $this->programs()->whereHas('programTerms', fn ($query) => $query->whereKey($programTermId))->exists();
    }

    public function programs(): BelongsToMany
    {
        // Only active assignments grant access; ended rows (removed_at) are kept as history.
        return $this->belongsToMany(Program::class, 'coordinator_program')->withTimestamps()
            ->withPivot(['assigned_at', 'removed_at'])->wherePivotNull('removed_at');
    }

    public function isAssignedToHost(int $hostEstablishmentId): bool
    {
        return $this->hostEstablishments()->whereKey($hostEstablishmentId)->exists();
    }

    /** @return HasOne<UserProfile, $this> */
    public function profile(): HasOne
    {
        return $this->hasOne(UserProfile::class);
    }

    /** @return HasOne<Student, $this> */
    public function student(): HasOne
    {
        return $this->hasOne(Student::class);
    }

    /** @return BelongsToMany<ProgramTerm, $this> */
    public function programTerms(): BelongsToMany
    {
        return $this->belongsToMany(ProgramTerm::class, 'program_term_user')->withTimestamps();
    }

    /** @return BelongsToMany<HostEstablishment, $this> */
    public function hostEstablishments(): BelongsToMany
    {
        return $this->belongsToMany(HostEstablishment::class, 'host_establishment_user')->withTimestamps();
    }

    /** @return HasMany<Placement, $this> */
    public function supervisedPlacements(): HasMany
    {
        return $this->hasMany(Placement::class, 'supervisor_id');
    }

    /** @return HasMany<PlacementDecision, $this> */
    public function placementDecisions(): HasMany
    {
        return $this->hasMany(PlacementDecision::class, 'decided_by');
    }

    /** @return HasMany<Document, $this> */
    public function documents(): HasMany
    {
        return $this->hasMany(Document::class, 'uploaded_by');
    }

    /** @return HasMany<RequirementReview, $this> */
    public function requirementReviews(): HasMany
    {
        return $this->hasMany(RequirementReview::class, 'reviewed_by');
    }

    /** @return HasMany<Evaluation, $this> */
    public function evaluations(): HasMany
    {
        return $this->hasMany(Evaluation::class, 'evaluator_id');
    }

    /** @return HasMany<TimeLog, $this> */
    public function verifiedTimeLogs(): HasMany
    {
        return $this->hasMany(TimeLog::class, 'verified_by');
    }
}
