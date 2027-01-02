<?php

namespace App\Services;

use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * Hours plan per batch (program term): rendered hours, projected completion date and an On Track / At Risk / Completed status.
 *
 * Settings live in program_terms.program_features['schedule'] and are set by the coordinator (Monitoring settings → Hours and duty).
 * A batch without settings keeps the old defaults: Monday–Friday, the daily hour limit from the monitoring rules,
 * and the placement's own end date. Holidays are config('internmatch.holidays') plus the batch's own extra dates.
 * Projected completion = today + ceil(hours left / hours per day) duty days, skipping non-duty days and holidays.
 */
class HoursPlan
{
    public const STATUS_LABELS = ['on_track' => 'On Track', 'at_risk' => 'At Risk', 'completed' => 'Completed'];

    /** The batch's normalized schedule settings. */
    public static function settings(?ProgramTerm $term, ?bool $rotation = null): array
    {
        $stored = (array) ($term?->program_features['schedule'] ?? []);
        $days = array_values(array_unique(array_filter(array_map('intval', (array) ($stored['duty_days'] ?? [])), fn ($d) => $d >= 1 && $d <= 7)));
        sort($days);
        $rules = array_merge(ProgressSummary::DEFAULTS, array_intersect_key($term?->monitoring_rules ?? [], ProgressSummary::DEFAULTS));
        $perDay = isset($stored['hours_per_day']) && (float) $stored['hours_per_day'] > 0 ? (float) $stored['hours_per_day'] : null;
        $date = fn ($value) => is_string($value) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $value) ? $value : null;
        $time = fn ($value) => is_string($value) && preg_match('/^\d{2}:\d{2}$/', $value) ? $value : null;
        $training = (array) ($stored['um_training'] ?? []);
        $rotation ??= Rotation::appliesTo($term?->program);

        return [
            'configured' => $stored !== [],
            'hours_per_day' => $perDay ?? (float) $rules['max_daily_hours'],
            'hours_per_day_set' => $perDay !== null,
            'duty_days' => $days === [] ? [1, 2, 3, 4, 5] : $days,
            'duty_start' => $time($stored['duty_start'] ?? null),
            'duty_end' => $time($stored['duty_end'] ?? null),
            'starts_on' => $date($stored['starts_on'] ?? null),
            'ends_on' => $date($stored['ends_on'] ?? null),
            'holidays' => array_values(array_filter(array_map($date, (array) ($stored['holidays'] ?? [])))),
            // UM Training phase and class info: programs with station rotation (BSCRIM) only.
            'um_training' => $rotation && $date($training['starts_on'] ?? null) && $date($training['ends_on'] ?? null)
                ? ['starts_on' => $training['starts_on'], 'ends_on' => $training['ends_on'], 'counts' => (bool) ($training['counts'] ?? true),
                    // Hours of in-campus training to finish before deployment (InCampusTraining); null = no minimum.
                    'required_hours' => isset($training['required_hours']) && (float) $training['required_hours'] > 0 ? (float) $training['required_hours'] : null] : null,
            'class_name' => $rotation && filled($stored['class_name'] ?? null) ? (string) $stored['class_name'] : null,
            'class_code' => $rotation && filled($stored['class_code'] ?? null) ? (string) $stored['class_code'] : null,
        ];
    }

    public static function isDutyDay(array $settings, CarbonImmutable $day): bool
    {
        return in_array($day->dayOfWeekIso, $settings['duty_days'], true)
            && ! in_array($day->toDateString(), config('internmatch.holidays', []), true)
            && ! in_array($day->toDateString(), $settings['holidays'], true);
    }

    /** Duty days from $from to $to, both included. */
    public static function dutyDays(array $settings, CarbonImmutable $from, CarbonImmutable $to): int
    {
        $count = 0;
        for ($day = $from->startOfDay(); $day->lte($to); $day = $day->addDay()) {
            $count += self::isDutyDay($settings, $day) ? 1 : 0;
        }

        return $count;
    }

    /** The $n-th duty day counting from $from (included). */
    public static function nthDutyDay(array $settings, CarbonImmutable $from, int $n): ?CarbonImmutable
    {
        for ($day = $from->startOfDay(), $i = 0; $i < 1500; $day = $day->addDay(), $i++) {
            if (self::isDutyDay($settings, $day) && --$n <= 0) {
                return $day;
            }
        }

        return null;
    }

    /** Certified (verified) minutes of the enrollment and of the student's earlier semesters of the same practicum; UM Training hours are left out when the batch says they do not count. */
    public static function renderedMinutes(StudentEnrollment $enrollment, ?array $settings = null, ?int $earlier = null): int
    {
        $settings ??= self::settings($enrollment->programTerm);
        $logs = TimeLog::whereHas('placement', fn ($q) => $q->where('student_enrollment_id', $enrollment->id))->where('status', 'verified');
        if ($settings['um_training'] && ! $settings['um_training']['counts']) {
            $logs->where(fn ($q) => $q->whereDate('work_date', '<', $settings['um_training']['starts_on'])->orWhereDate('work_date', '>', $settings['um_training']['ends_on']));
        }

        // Approved in-campus training hours (in_campus_logs) count too when the phase counts.
        $inCampus = $settings['um_training'] && $settings['um_training']['counts']
            ? (int) DB::table('in_campus_logs')->where('student_enrollment_id', $enrollment->id)->where('status', 'approved')->sum('minutes') : 0;

        return (int) $logs->sum('credited_minutes') + $inCampus + ($earlier ?? EarlierHours::minutes($enrollment->id));
    }

    /** The plan for one intern. */
    public static function forEnrollment(StudentEnrollment $enrollment, ?Placement $placement = null, ?CarbonImmutable $today = null, ?int $earlier = null): array
    {
        $term = $enrollment->programTerm;
        $settings = self::settings($term);
        $zone = config('internmatch.timezone');
        $today ??= CarbonImmutable::now($zone)->startOfDay();
        $ends = $settings['ends_on'] ?? ($settings['configured'] ? null : $placement?->ends_on?->toDateString()) ?? $term->academicTerm?->ends_on?->toDateString();
        $starts = $settings['starts_on'] ?? $term->academicTerm?->starts_on?->toDateString();
        // A day already logged is spent: count from tomorrow.
        $loggedToday = TimeLog::whereHas('placement', fn ($q) => $q->where('student_enrollment_id', $enrollment->id))->whereDate('work_date', $today->toDateString())->exists();

        return self::evaluate($settings, $term->program->required_ojt_hours, self::renderedMinutes($enrollment, $settings, $earlier),
            $starts ? CarbonImmutable::parse($starts, $zone) : null, $ends ? CarbonImmutable::parse($ends, $zone) : null,
            $loggedToday ? $today->addDay() : $today, $enrollment->student?->user?->name ?? 'This intern');
    }

    /** The plan for any group (one intern or a platoon average). */
    public static function evaluate(array $settings, ?int $requiredHours, int $renderedMinutes, ?CarbonImmutable $starts, ?CarbonImmutable $ends, CarbonImmutable $from, string $who): array
    {
        $rendered = round($renderedMinutes / 60, 1);
        $base = ['required_hours' => $requiredHours, 'rendered_hours' => $rendered, 'hours_per_day' => $settings['hours_per_day'],
            'ends_on' => $ends?->toDateString(), 'status' => null, 'status_label' => null, 'hours_left' => null, 'progress_text' => null,
            'projected_on' => null, 'duty_days_needed' => null, 'duty_days_left' => null, 'warning' => null];
        if (! $requiredHours) {
            return $base;
        }
        $leftMinutes = max(0, $requiredHours * 60 - $renderedMinutes);
        $left = round($leftMinutes / 60, 1);
        $text = self::hours($rendered).' of '.$requiredHours.' hours - '.($leftMinutes === 0 ? 'completed' : self::hours($left).' hours left');
        if ($leftMinutes === 0) {
            return [...$base, 'status' => 'completed', 'status_label' => 'Completed', 'hours_left' => 0, 'progress_text' => $text];
        }
        $from = $starts && $from->lt($starts) ? $starts : $from;
        $needed = (int) ceil($leftMinutes / ($settings['hours_per_day'] * 60));
        $available = $ends ? ($from->gt($ends) ? 0 : self::dutyDays($settings, $from, $ends)) : null;
        $status = $available !== null && $needed > $available ? 'at_risk' : 'on_track';
        $warning = $status === 'at_risk' ? sprintf('%s may not finish %d hours by %s. %d more duty day%s %s needed; only %d %s left.',
            $who, $requiredHours, $ends->format('M j'), $needed, $needed === 1 ? '' : 's', $needed === 1 ? 'is' : 'are', $available, $available === 1 ? 'is' : 'are') : null;

        return [...$base, 'status' => $status, 'status_label' => self::STATUS_LABELS[$status], 'hours_left' => $left, 'progress_text' => $text,
            'projected_on' => self::nthDutyDay($settings, $from, $needed)?->toDateString(), 'duty_days_needed' => $needed, 'duty_days_left' => $available, 'warning' => $warning];
    }

    private static function hours(float $value): string
    {
        return fmod($value, 1.0) === 0.0 ? (string) (int) $value : number_format($value, 1);
    }
}
