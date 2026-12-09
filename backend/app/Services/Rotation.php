<?php

namespace App\Services;

use App\Models\Program;
use App\Models\RotationAssignment;
use App\Models\RotationStation;
use App\Models\StudentEnrollment;
use Carbon\CarbonImmutable;

/**
 * Station rotation (programs in config('internmatch.rotation.programs'), BSCRIM): every week each platoon moves to the
 * next station in the batch's station order, wrapping around. A station with no platoon that week is Vacant.
 * Validation reports problems in plain words and never changes the schedule.
 */
class Rotation
{
    public static function appliesTo(?Program $program): bool
    {
        $codes = array_map('strtoupper', config('internmatch.rotation.programs', []));

        return $program !== null && in_array(strtoupper((string) $program->code), $codes, true);
    }

    /** Last duty day of the week that starts on $monday (Saturday for Monday–Saturday duty, Friday for Monday–Friday). */
    public static function weekEnd(array $settings, CarbonImmutable $monday): CarbonImmutable
    {
        $last = max(array_filter($settings['duty_days'], fn ($d) => $d <= 7) ?: [5]);

        return $monday->addDays($last - 1);
    }

    /** "Nov 16-21" or "Nov 30-Dec 5". */
    public static function weekLabel(array $settings, CarbonImmutable $monday): string
    {
        $end = self::weekEnd($settings, $monday);

        return $monday->format('M j').'-'.($end->month === $monday->month ? $end->format('j') : $end->format('M j'));
    }

    /**
     * Weeks for $count weeks from $monday: [['week_starts_on', 'cycle', 'cells' => [platoon => station code]]].
     * $starts gives each platoon's station in the first week; each later week moves it one station forward.
     */
    public static function generate(array $stations, array $platoons, array $starts, CarbonImmutable $monday, int $count, int $firstCycle = 1): array
    {
        $n = count($stations);
        $weeks = [];
        for ($w = 0; $w < $count; $w++) {
            $cells = [];
            foreach ($platoons as $platoon) {
                $index = array_search($starts[$platoon] ?? null, $stations, true);
                $cells[$platoon] = $index === false ? null : $stations[($index + $w) % $n];
            }
            $weeks[] = ['week_starts_on' => $monday->addWeeks($w)->toDateString(), 'cycle' => $firstCycle + intdiv($w, max(1, $n)), 'cells' => $cells];
        }

        return $weeks;
    }

    /** Problems with a schedule, each explaining what to fix. Empty when it can be saved. */
    public static function validate(array $settings, array $stations, array $platoons, array $weeks): array
    {
        $issues = [];
        $n = count($stations);
        if ($n === 0) {
            return ['Add at least one station.'];
        }
        if ($platoons === []) {
            return ['Add at least one platoon.'];
        }
        if (count($platoons) > $n) {
            return [sprintf('There are %d platoons but only %d stations. Each platoon needs its own station every week.', count($platoons), $n)];
        }
        $seen = [];
        foreach ($weeks as $week) {
            $date = CarbonImmutable::parse($week['week_starts_on']);
            $label = 'Week '.self::weekLabel($settings, $date);
            if (! $date->isMonday()) {
                $issues[] = $label.': the week must start on a Monday.';

                continue;
            }
            if (isset($seen[$date->toDateString()])) {
                $issues[] = $label.': this week is listed twice. Keep one.';

                continue;
            }
            $seen[$date->toDateString()] = true;
            $cells = $week['cells'] ?? [];
            $parts = [];
            $used = array_count_values(array_filter(array_map(fn ($p) => $cells[$p] ?? null, $platoons), fn ($code) => in_array($code, $stations, true)));
            $vacant = array_values(array_diff($stations, array_keys($used)));
            $unknown = array_values(array_unique(array_filter(array_map(fn ($p) => $cells[$p] ?? null, $platoons), fn ($code) => filled($code) && ! in_array($code, $stations, true))));
            // One station is expected to be Vacant for each station more than there are platoons; more than that means a platoon is misplaced.
            if (count($vacant) > $n - count($platoons)) {
                $parts[] = self::listing($vacant).' '.(count($vacant) === 1 ? 'has' : 'have').' no platoon';
            }
            foreach ($unknown as $code) {
                $parts[] = $code.' is not a known station';
            }
            foreach ($used as $code => $times) {
                if ($times > 1) {
                    $names = array_values(array_filter($platoons, fn ($p) => ($cells[$p] ?? null) === $code));
                    $parts[] = $code.' has '.$times.' platoons ('.self::listing($names).')';
                }
            }
            $missing = array_values(array_filter($platoons, fn ($p) => blank($cells[$p] ?? null)));
            if ($missing !== []) {
                $parts[] = self::listing($missing).' '.(count($missing) === 1 ? 'has' : 'have').' no station';
            }
            if ($parts !== []) {
                $issues[] = $label.': '.self::listing($parts).'.';
            }
        }
        // Each cycle: every platoon visits each station once (a cycle has as many weeks as there are stations).
        foreach (collect($weeks)->groupBy('cycle') as $cycle => $group) {
            foreach ($platoons as $platoon) {
                $visits = array_count_values(array_filter($group->map(fn ($w) => $w['cells'][$platoon] ?? null)->all(), fn ($code) => in_array($code, $stations, true)));
                $twice = array_keys(array_filter($visits, fn ($t) => $t > 1));
                $never = $group->count() >= $n ? array_values(array_diff($stations, array_keys($visits))) : [];
                $parts = [];
                if ($twice !== []) {
                    $parts[] = 'goes to '.self::listing($twice).' more than once';
                }
                if ($never !== []) {
                    $parts[] = 'never goes to '.self::listing($never);
                }
                if ($parts !== []) {
                    $issues[] = 'Cycle '.$cycle.': '.$platoon.' '.implode(' and ', $parts).'. Each platoon should visit every station once per cycle.';
                }
            }
        }

        return $issues;
    }

    /**
     * The student's line for this week, e.g. "This week: Tagum City Jail - Female Dormitory, 6:00 AM - 12:00 PM".
     * Null when the program has no rotation or nothing is scheduled for the intern's platoon this week.
     */
    public static function thisWeek(StudentEnrollment $enrollment, ?CarbonImmutable $today = null): ?array
    {
        $term = $enrollment->programTerm;
        if (! self::appliesTo($term?->program)) {
            return null;
        }
        $settings = HoursPlan::settings($term);
        $today ??= CarbonImmutable::now(config('internmatch.timezone'))->startOfDay();
        $time = $settings['duty_start'] && $settings['duty_end']
            ? ', '.CarbonImmutable::createFromFormat('H:i', $settings['duty_start'])->format('g:i A').' - '.CarbonImmutable::createFromFormat('H:i', $settings['duty_end'])->format('g:i A') : '';
        $training = $settings['um_training'];
        if ($training && $today->betweenIncluded(CarbonImmutable::parse($training['starts_on']), CarbonImmutable::parse($training['ends_on']))) {
            $um = RotationStation::where('program_term_id', $term->id)->where('code', 'UM')->value('name');

            return ['phase' => 'um_training', 'station' => null, 'text' => 'This week: UM Training'.($um ? ' at '.$um : '').$time];
        }
        $assignment = $enrollment->rotation_platoon_id ? RotationAssignment::where('program_term_id', $term->id)
            ->where('rotation_platoon_id', $enrollment->rotation_platoon_id)->whereDate('week_starts_on', $today->startOfWeek()->toDateString())
            ->with('station', 'platoon')->first() : null;
        if (! $assignment) {
            return null;
        }
        $station = $assignment->station;
        $sex = $enrollment->student?->sex;
        if ($station->locations) {
            $place = $sex && isset($station->locations[$sex]) ? $station->locations[$sex] : null;
            $text = $place ? 'This week: '.$place.$time
                : 'This week: '.($station->name ?: $station->code).' ('.$station->code.')'.$time.'. Your dormitory is not set yet; ask your coordinator.';
        } else {
            $text = 'This week: '.($station->name ? $station->name.' ('.$station->code.')' : $station->code).$time;
        }

        return ['phase' => 'rotation', 'station' => $station->code, 'platoon' => $assignment->platoon->name, 'text' => $text];
    }

    private static function listing(array $items): string
    {
        $items = array_values($items);

        return count($items) <= 1 ? (string) ($items[0] ?? '') : implode(', ', array_slice($items, 0, -1)).' and '.end($items);
    }
}
