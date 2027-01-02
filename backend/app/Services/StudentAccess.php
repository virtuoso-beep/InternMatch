<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;

class StudentAccess
{
    public static function enrollments(User $user): Builder
    {
        $query = StudentEnrollment::query();
        if ($user->status !== AccountStatus::Active || $user->must_change_password) {
            return $query->whereRaw('1 = 0');
        }

        $query = match ($user->role) {
            Role::Admin => $query,
            Role::Student => $query->whereHas('student', fn ($student) => $student->where('user_id', $user->id)),
            Role::Coordinator, Role::Dean => $query->whereHas('programTerm', fn ($term) => $term->whereIn('program_id', $user->programs()->where('is_active', true)->select('programs.id'))),
            Role::Supervisor => $query->whereHas('currentPlacement', fn ($placement) => $placement->where('supervisor_id', $user->id)
                ->whereIn('host_establishment_id', $user->hostEstablishments()->select('host_establishments.id'))),
            default => $query->whereRaw('1 = 0'),
        };

        return self::ofItsWorld($user, $query, 'student_enrollments.is_synthetic');
    }

    /**
     * Test data and real data stay apart when a record is opened by its id, not only in the lists. A test account
     * reaches test records only. An account in Real data (the "Test data" switch is off) cannot read test records.
     * With the switch on nothing is narrowed further, and saving is left as it is, so what works today keeps working.
     * Students only ever reach their own records, so they are not narrowed.
     */
    public static function ofItsWorld(User $user, Builder $query, string $column): Builder
    {
        if ($user->role === Role::Student) {
            return $query;
        }
        if ($user->is_synthetic) {
            return $query->where($column, true);
        }
        $request = request();
        if ($request->is('api/*') && $request->isMethodSafe() && ! $request->boolean('include_synthetic')) {
            return $query->where($column, false);
        }

        return $query;
    }
}
