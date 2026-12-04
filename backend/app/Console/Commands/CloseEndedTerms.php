<?php

namespace App\Console\Commands;

use App\Support\AcademicCalendar;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Closes every academic term whose end date has passed, so the system always works with the real current
 * semester. Nothing is deleted: the term's students, placements and documents move to History in the lists
 * and stay available for reports. Run daily by the scheduler; --dry-run only lists what would close.
 */
class CloseEndedTerms extends Command
{
    protected $signature = 'internmatch:close-ended-terms {--dry-run : List the terms without closing them}';

    protected $description = 'Close academic terms whose end date has passed (their records move to History)';

    public function handle(): int
    {
        $today = AcademicCalendar::today();
        $ended = DB::table('academic_terms')->where('is_active', true)->whereNotNull('ends_on')->where('ends_on', '<', $today)->get(['id', 'code', 'name', 'ends_on']);
        foreach ($ended as $term) {
            $this->line("{$term->code} ({$term->name}) ended on {$term->ends_on}");
        }
        if ($ended->isEmpty()) {
            $this->info('No open term has ended.');

            return self::SUCCESS;
        }
        if ($this->option('dry-run')) {
            $this->comment('Dry run: nothing was changed.');

            return self::SUCCESS;
        }
        DB::table('academic_terms')->whereIn('id', $ended->pluck('id'))->update(['is_active' => false, 'updated_at' => now()]);
        $this->info($ended->count().' term(s) closed. Their records are now under History.');

        return self::SUCCESS;
    }
}
