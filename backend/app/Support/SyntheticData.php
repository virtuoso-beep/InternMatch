<?php

namespace App\Support;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\User;
use Illuminate\Http\Request;

/**
 * Test data (is_synthetic = 1) is kept apart from real data for every role. Each person has the "Test data"
 * switch, which picks the environment they work in:
 *  - Students, semesters (academic terms), batches (program terms) and everything that hangs off them
 *    (enrollments, placements, opportunities, placement lists, reports) are strictly separate: switch off shows
 *    only real records, switch on shows only test records. Use hide().
 *  - Host establishments (HTE), their supervisors and agreements (MOA) are shared, fixed records: real ones are
 *    available in both environments and are never copied or changed by test work. Use shared().
 * What is saved while the switch is on, or by a test account, is test data.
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

    /** True when the viewer works in Real data (the switch is off): test rows must be left out. */
    public static function excluded(Request $request): bool
    {
        $user = $request->user();
        if (! $user instanceof User || ! self::canInclude($user)) {
            return true;
        }

        // A test account always works in Test data. For everyone else the switch decides: off is Real data.
        if ($user->is_synthetic) {
            return false;
        }

        return ! $request->boolean('include_synthetic');
    }

    /** The environment the viewer works in: true = Test data, false = Real data. */
    public static function testView(Request $request): bool
    {
        return ! self::excluded($request);
    }

    /**
     * Students, semesters and batches: only the rows of the viewer's environment (switch off = real only,
     * switch on = test only). `$column` is the flag column, qualified when the query joins tables.
     */
    public static function hide(Request $request, mixed $query, string $column = 'is_synthetic'): mixed
    {
        return $query->where($column, self::testView($request));
    }

    /**
     * Shared records (HTE, MOA, supervisors, accounts, logs): real rows in both environments; test rows only in
     * Test data.
     */
    public static function shared(Request $request, mixed $query, string $column = 'is_synthetic'): mixed
    {
        return $query->when(self::excluded($request), fn ($q) => $q->where($column, false));
    }

    /**
     * Stops a save that would put records into a semester of the other environment (a test student into a real
     * semester, or the reverse). `$term` is an academic term id or model.
     */
    public static function ensureSameEnvironment(mixed $term, ?bool $test = null): void
    {
        $test ??= self::savingAsTest();
        $termIsTest = (bool) ($term instanceof AcademicTerm ? $term->is_synthetic : AcademicTerm::whereKey($term)->value('is_synthetic'));
        abort_if($termIsTest !== $test, 422, $termIsTest
            ? 'This semester belongs to Test data. Turn the Test data switch on to work with it.'
            : 'This semester belongs to Real data. Turn the Test data switch off to work with it.');
    }

    /** Response block telling the UI whether the switch exists and what it is set to. */
    public static function meta(Request $request): array
    {
        return ['can_include' => self::canInclude($request->user()), 'included' => ! self::excluded($request)];
    }
}
