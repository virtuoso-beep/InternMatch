<?php

namespace App\Support;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Http\Request;

/**
 * Test data (is_synthetic = 1) is kept apart from real data for every role. Each person has the "Test data"
 * switch: off shows only real records, on shows test records too, and what is saved while it is on is test data.
 * The switch decides for every account; what a test account saves is always test data.
 */
final class SyntheticData
{
    public const ROLES = [Role::Coordinator, Role::Dean, Role::Admin, Role::Student, Role::Supervisor];

    public static function canInclude(User $user): bool
    {
        return in_array($user->role, self::ROLES, true);
    }

    /**
     * True while the person saving has the "Test data" switch on: what they add now is test data. Only for saves
     * (not reads), and only for people who have the switch (coordinators, admins...).
     */
    public static function savingAsTest(): bool
    {
        $request = request();
        $user = $request->user();

        // Saved with the switch on, or by a test account: test data.
        return ! $request->isMethod('GET') && $user instanceof User && self::canInclude($user)
            && ($request->boolean('include_synthetic') || (bool) $user->is_synthetic);
    }

    /** True when synthetic rows must be left out of the current aggregate view. */
    public static function excluded(Request $request): bool
    {
        $user = $request->user();
        if (! $user instanceof User || ! self::canInclude($user)) {
            return true;
        }

        // A test student always sees their own records (a student only ever sees their own). For everyone else the
        // switch decides: off shows only real records.
        if ($user->role === Role::Student && $user->is_synthetic) {
            return false;
        }

        return ! $request->boolean('include_synthetic');
    }

    /**
     * Leave test records out of a list query unless the viewer turned "Include test data" on.
     * `$column` is the flag column, qualified when the query joins tables.
     */
    public static function hide(Request $request, mixed $query, string $column = 'is_synthetic'): mixed
    {
        return $query->when(self::excluded($request), fn ($q) => $q->where($column, false));
    }

    /** Response block telling the UI whether the switch exists and what it is set to. */
    public static function meta(Request $request): array
    {
        return ['can_include' => self::canInclude($request->user()), 'included' => ! self::excluded($request)];
    }
}
