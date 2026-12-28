<?php

namespace App\Console\Commands;

use App\Models\AcademicTerm;
use App\Support\AcademicCalendar;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Moves the semesters on, only when the calendar says so.
 *
 * A semester stays current, with all its records visible, until the next semester of the same environment (real or
 * test) has begun, even after its own end date has passed. Only then does it close, and its records move to History.
 * The latest semester that has begun is kept open. Nothing is deleted. A semester the coordinator or administrator
 * closed by hand (an availability change in the audit trail) is never reopened here. Run daily; --dry-run lists the changes.
 */
class AdvanceTerms extends Command
{
    protected $signature = 'internmatch:advance-terms {--dry-run : List the changes without making them}';

    protected $description = 'Close a semester only after the next one has begun; keep the current semester open until then';

    public function handle(): int
    {
        $today = AcademicCalendar::today();
        $closing = [];
        $reopening = [];
        $terms = DB::table('academic_terms')->whereNull('archived_at')->whereNotNull('starts_on')->orderBy('id')->get();
        foreach ($terms as $term) {
            $nextBegun = $terms->contains(fn ($other) => (int) $other->is_synthetic === (int) $term->is_synthetic
                && $other->starts_on > $term->starts_on && $other->starts_on <= $today);
            $begun = $term->starts_on <= $today;
            if ($term->is_active && $nextBegun) {
                $closing[] = $term;
            } elseif (! $term->is_active && $begun && ! $nextBegun && ! $this->closedByHand($term->id)) {
                $reopening[] = $term;
            }
        }
        foreach ($closing as $term) {
            $this->change($term, false, 'next_semester_began');
        }
        foreach ($reopening as $term) {
            $this->change($term, true, 'current_until_next_semester_begins');
        }
        $this->info('Closed: '.count($closing).'. Reopened as current: '.count($reopening).'.'.($this->option('dry-run') ? ' Dry run, nothing changed.' : ''));
        foreach ($closing as $term) {
            $this->line("close {$term->code} ({$term->name})");
        }
        foreach ($reopening as $term) {
            $this->line("reopen {$term->code} ({$term->name})");
        }

        return self::SUCCESS;
    }

    private function change(object $term, bool $open, string $reason): void
    {
        if ($this->option('dry-run')) {
            return;
        }
        $record = AcademicTerm::query()->findOrFail($term->id);
        $record->update(['is_active' => $open]);
        DB::table('audit_logs')->insert([
            'actor_id' => null, 'program_id' => null, 'action' => $open ? 'academic_term.reopened_automatically' : 'academic_term.closed_automatically',
            'subject_type' => (new AcademicTerm)->getMorphClass(), 'subject_id' => $term->id,
            'changes' => json_encode(['reason' => $reason, 'date' => AcademicCalendar::today()], JSON_THROW_ON_ERROR),
            'created_at' => now(), 'is_synthetic' => (bool) $term->is_synthetic,
        ]);
    }

    private function closedByHand(int $termId): bool
    {
        return DB::table('audit_logs')->where('action', 'academic_term.availability_updated')
            ->where('subject_type', (new AcademicTerm)->getMorphClass())->where('subject_id', $termId)->exists();
    }
}
