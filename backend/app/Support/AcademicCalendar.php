<?php

namespace App\Support;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;

/**
 * Current semester versus History.
 *
 * A term is current while it is open (is_active). A term closes only after the next term of its environment has
 * begun (internmatch:advance-terms, daily), so the current term stays visible past its end date until then. Records of closed terms
 * are never deleted or moved: lists show the current terms by default and the closed ones under History.
 */
final class AcademicCalendar
{
    /** Today in the system time zone (Asia/Manila), never a stored or hard-coded date. */
    public static function today(): string
    {
        return now(config('internmatch.timezone'))->toDateString();
    }

    /**
     * The batch dashboards open on: the open term that includes today (real terms before test terms, then the
     * most recently started). Before the first term starts it is the next one; after the last one ends, the latest.
     *
     * @param  iterable<AcademicTerm>  $terms
     */
    public static function current(iterable $terms): ?AcademicTerm
    {
        $today = self::today();
        $all = collect($terms);
        $order = fn ($items) => $items->sortBy([fn ($a, $b) => (int) $a->is_synthetic <=> (int) $b->is_synthetic, fn ($a, $b) => strcmp((string) $b->starts_on?->toDateString(), (string) $a->starts_on?->toDateString())]);
        $running = $all->filter(fn ($t) => $t->is_active && $t->starts_on && $t->starts_on->toDateString() <= $today && (! $t->ends_on || $t->ends_on->toDateString() >= $today));
        if ($running->isNotEmpty()) {
            return $order($running)->first();
        }
        $upcoming = $all->filter(fn ($t) => $t->starts_on && $t->starts_on->toDateString() > $today)
            ->sortBy([fn ($a, $b) => (int) $a->is_synthetic <=> (int) $b->is_synthetic, fn ($a, $b) => strcmp($a->starts_on->toDateString(), $b->starts_on->toDateString())]);

        return $upcoming->first() ?? $order($all)->first();
    }

    /**
     * A term as people say it: "AY 2025–2026 · 1st Semester", with the dates when asked:
     * "AY 2025–2026 · 1st Semester (Aug 19 – Dec 18, 2025)".
     */
    public static function label(AcademicTerm $term, bool $withDates = false): string
    {
        $name = trim((string) $term->name);
        $semester = match (true) {
            (bool) preg_match('/\b(first|1st)\b/i', $name) => '1st Semester',
            (bool) preg_match('/\b(second|2nd)\b/i', $name) => '2nd Semester',
            (bool) preg_match('/\bsummer\b/i', $name) => 'Summer',
            default => $name,
        };
        // Plain names only: a bracket tag in the stored name (e.g. "(Real history)", "(Test data)") is not shown;
        // test and real semesters are already kept apart by the Test data switch.
        $year = str_replace('-', '–', (string) $term->academic_year);
        $label = ($year !== '' ? 'AY '.$year.' · ' : '').$semester;
        if (! $withDates || ! $term->starts_on || ! $term->ends_on) {
            return $label;
        }
        $from = $term->starts_on;
        $to = $term->ends_on;
        // Exact days not known: months and the year only, e.g. "· Jan – May 2026".
        if ($term->dates_approximate) {
            return $label.' · '.($from->year === $to->year
                ? $from->format('M').' – '.$to->format('M Y')
                : $from->format('M Y').' – '.$to->format('M Y'));
        }
        // The start month only, then the full end date: "· Aug – Dec 18, 2026"; across years "· Nov 2025 – Mar 27, 2026".
        $dates = $from->year === $to->year
            ? $from->format('M').' – '.$to->format('M j, Y')
            : $from->format('M Y').' – '.$to->format('M j, Y');

        return $label.' · '.$dates;
    }

    public static function wantsHistory(Request $request): bool
    {
        return $request->query('period') === 'history';
    }

    /**
     * Limit an enrollment-based list to the current terms, or to History when ?period=history.
     * Students see all of their own enrollments, so they are never filtered. Supervisors, coordinators, deans
     * and admins see the current terms unless they open History.
     *
     * @param  string  $column  the program_term_id column of the query
     */
    public static function scope(Request $request, mixed $query, string $column = 'student_enrollments.program_term_id'): mixed
    {
        if (! in_array($request->user()?->role, [Role::Coordinator, Role::Dean, Role::Admin, Role::Supervisor], true)) {
            return $query;
        }
        // Only the semesters of the viewer's environment (Test data switch on = test semesters, off = real).
        $mine = AcademicTerm::query()->where('is_synthetic', SyntheticData::testView($request))->select('id');
        $open = ProgramTerm::query()->whereIn('academic_term_id', AcademicTerm::query()->where('is_active', true)->select('id'))
            ->whereIn('academic_term_id', $mine)->select('id');
        if (! self::wantsHistory($request)) {
            // A student whose internship ended before the required hours stays in the current term's lists (with
            // the advice to extend) even after their own term ended, until they finish or are marked not continuing.
            $id = str_contains($column, '.') ? strtok($column, '.').'.id' : 'id';

            return $query->where(fn ($q) => $q->whereIn($column, $open)->orWhereIn($id, self::unfinished()->whereIn('program_term_id', ProgramTerm::query()->whereIn('academic_term_id', $mine)->select('id'))));
        }
        // History is grouped by term: ?history_term_id= narrows it to one closed term.
        $term = (int) $request->query('history_term_id');

        return $query->whereNotIn($column, $open)
            ->whereIn($column, ProgramTerm::query()->whereIn('academic_term_id', $mine)->select('id'))
            ->when($term > 0, fn ($q) => $q->whereIn($column, ProgramTerm::query()->where('academic_term_id', $term)->select('id')));
    }

    /**
     * Enrollments of ended terms still owing hours: an internship ended as Incomplete, none completed, still
     * enrolled, and not moved or marked not continuing. They need an extension.
     */
    public static function unfinished(): Builder
    {
        $open = ProgramTerm::query()->whereIn('academic_term_id', AcademicTerm::query()->where('is_active', true)->select('id'))->select('id');

        return StudentEnrollment::query()->where('status', 'enrolled')->whereNull('term_outcome')
            ->whereNotIn('program_term_id', $open)
            ->whereHas('placements', fn ($p) => $p->where('status', 'incomplete'))
            ->whereDoesntHave('placements', fn ($p) => $p->where('status', 'completed'))
            ->select('student_enrollments.id');
    }
}
