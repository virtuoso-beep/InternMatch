<?php

namespace App\Services;

use App\Models\FormationAttendance;
use App\Models\Placement;
use App\Models\Program;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;

/**
 * Monday formation (BSCRIM only): interns attend formation at UMTC every Monday at 6:00 AM, then go to their company.
 * The programs, time and place come from config('internmatch.formation'). A Monday that is a holiday has no formation.
 */
class Formation
{
    public static function appliesTo(?Program $program): bool
    {
        $codes = array_map('strtoupper', config('internmatch.formation.programs', []));

        return $program !== null && in_array(strtoupper((string) $program->code), $codes, true);
    }

    /** What the pages show: "Every Monday, 6:00 AM, UM Tagum College (UMTC)". */
    public static function info(): array
    {
        $time = CarbonImmutable::createFromFormat('H:i', (string) config('internmatch.formation.time', '06:00'));

        return ['day' => 'Monday', 'time' => $time ? $time->format('g:i A') : '6:00 AM', 'place' => (string) config('internmatch.formation.place', 'UM Tagum College (UMTC)')];
    }

    public static function isFormationDay(CarbonInterface $date): bool
    {
        return $date->isMonday() && ! in_array($date->toDateString(), config('internmatch.holidays', []), true);
    }

    /** The most recent formation day on or before $date (holiday Mondays skipped). */
    public static function latestOnOrBefore(CarbonImmutable $date): CarbonImmutable
    {
        $day = $date->isMonday() ? $date : $date->previous(CarbonInterface::MONDAY);
        while (! self::isFormationDay($day)) {
            $day = $day->subWeek();
        }

        return $day;
    }

    /** The next formation day from $date on, within the placement's dates; null when none is left. */
    public static function nextFor(Placement $placement, CarbonImmutable $from): ?CarbonImmutable
    {
        $day = $from->isMonday() ? $from : $from->next(CarbonInterface::MONDAY);
        $starts = $placement->starts_on ? CarbonImmutable::parse($placement->starts_on->toDateString(), $from->timezone) : null;
        $ends = $placement->ends_on ? CarbonImmutable::parse($placement->ends_on->toDateString(), $from->timezone) : null;
        while ($starts && $day->lt($starts)) {
            $day = $day->addWeek();
        }
        for ($i = 0; $i < 60; $i++, $day = $day->addWeek()) {
            if ($ends && $day->gt($ends)) {
                return null;
            }
            if (self::isFormationDay($day)) {
                return $day;
            }
        }

        return null;
    }

    /** The block shown on My Internship (student) and on the intern's page (supervisor, coordinator); null when not BSCRIM. */
    public static function forPlacement(Placement $placement): ?array
    {
        $enrollment = $placement->studentEnrollment;
        if (! self::appliesTo($enrollment?->programTerm?->program)) {
            return null;
        }
        $today = CarbonImmutable::now(config('internmatch.timezone'))->startOfDay();
        $records = FormationAttendance::query()->where('student_enrollment_id', $enrollment->id)->orderByDesc('held_on')->get(['held_on', 'status', 'note']);
        $next = in_array($placement->status->value, ['active', 'approved'], true) ? self::nextFor($placement, $today) : null;

        return [...self::info(), 'next_on' => $next?->toDateString(),
            'counts' => collect(FormationAttendance::STATUSES)->mapWithKeys(fn ($s) => [$s => $records->where('status', $s)->count()])->all(),
            'recent' => $records->take(8)->map(fn ($r) => ['held_on' => $r->held_on->toDateString(), 'status' => $r->status, 'note' => $r->note])->values()->all()];
    }
}
