<?php

namespace App\Console\Commands;

use App\Services\AutoRecommendations;
use Illuminate\Console\Command;

/** Keeps every unplaced student's recommendation list current (runs on the schedule; safe to run any time). */
class RefreshRecommendations extends Command
{
    protected $signature = 'internmatch:refresh-recommendations';

    protected $description = 'Generate recommendations for unplaced students whose list is missing or out of date';

    public function handle(AutoRecommendations $auto): int
    {
        $counts = $auto->sweep();
        $this->info("Recommendations: {$counts['generated']} made, {$counts['current']} already current, {$counts['waiting']} waiting for skills, {$counts['failed']} failed.");

        return self::SUCCESS;
    }
}
