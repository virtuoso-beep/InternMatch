<?php

namespace App\Console\Commands;

use App\Services\AutoOpenings;
use Illuminate\Console\Command;

/** Makes or updates the automatic openings of every company that already has slots in an open semester. */
class SyncAutoOpenings extends Command
{
    protected $signature = 'internmatch:sync-openings';

    protected $description = 'Carry slots into semesters that began, then make or update the automatic openings (open semesters only)';

    public function handle(): int
    {
        $this->info('Company slots carried into semesters that began: '.AutoOpenings::carryForward());
        $this->info('Openings created or changed: '.AutoOpenings::syncAll());

        return self::SUCCESS;
    }
}
