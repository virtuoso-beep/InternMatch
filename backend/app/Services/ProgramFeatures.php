<?php

namespace App\Services;

use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use Carbon\CarbonInterface;

/**
 * Features a program switches on for itself, per term:
 * - report_every_weeks: 1 (weekly journal) or 2 (one report every two weeks);
 * - clearances: checks that must be marked Cleared before deployment (medical, neuro-psychological, physical fitness, drug test);
 * - rotation_areas: areas the intern must cover (for example the four HR areas); empty means off.
 */
class ProgramFeatures
{
    public const CLEARANCES = [
        'medical' => 'Medical exam',
        'neuro' => 'Neuro-psychological exam',
        'fitness' => 'Physical fitness check',
        'drug' => 'Drug test',
    ];

    public static function for(?ProgramTerm $term): array
    {
        $stored = $term?->program_features ?? [];
        $every = (int) ($stored['report_every_weeks'] ?? 1);

        return [
            'report_every_weeks' => in_array($every, [1, 2], true) ? $every : 1,
            'clearances' => array_values(array_intersect(array_keys(self::CLEARANCES), (array) ($stored['clearances'] ?? []))),
            'rotation_areas' => array_values(array_filter(array_map('strval', (array) ($stored['rotation_areas'] ?? [])), fn ($area) => $area !== '')),
        ];
    }

    /** Names of the clearances this program requires that the student does not have yet. */
    public static function pendingClearances(StudentEnrollment $enrollment): array
    {
        $done = $enrollment->clearances ?? [];

        return collect(self::for($enrollment->programTerm)['clearances'])
            ->reject(fn ($kind) => ($done[$kind]['status'] ?? null) === 'cleared')
            ->map(fn ($kind) => self::CLEARANCES[$kind])->values()->all();
    }

    /** Whether a report may start on this Monday: weekly any Monday, every two weeks only on the first Monday of each 2-week period. */
    public static function reportStartsOn(Placement $placement, CarbonInterface $monday): bool
    {
        $every = self::for($placement->studentEnrollment->programTerm)['report_every_weeks'];
        if ($every === 1 || ! $placement->starts_on) {
            return true;
        }
        $anchor = $placement->starts_on->toImmutable()->startOfWeek();

        return intdiv((int) $anchor->diffInDays($monday->toImmutable()->startOfDay(), false), 7) % $every === 0;
    }
}
