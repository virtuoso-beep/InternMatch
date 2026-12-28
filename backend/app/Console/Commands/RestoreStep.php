<?php

namespace App\Console\Commands;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;

/**
 * The application's part of a restore (FR-19), run by deploy/restore.py. "prepare" checks a restored copy in its
 * separate database and clears what must not come back to life: queued jobs, cache, sessions and sign-in links.
 * "finish" checks the live database after the switch, signs everyone out and writes the audit entry.
 */
class RestoreStep extends Command
{
    protected $signature = 'internmatch:restore-step {step : prepare or finish}
        {--expect-database= : Stops when Laravel is connected to another database}
        {--operation=} {--for= : restore or undo} {--backup=} {--actor-email=}';

    protected $description = 'Check a restored database (used by the restore helper, not by hand)';

    protected $hidden = true;

    public function handle(): int
    {
        $step = $this->argument('step');
        $expected = (string) $this->option('expect-database');
        $connected = DB::selectOne('select database() as name')->name;
        if (! in_array($step, ['prepare', 'finish'], true) || $expected === '' || $connected !== $expected) {
            return $this->stop("Unexpected step or database: connected to {$connected}.");
        }
        if ($problem = $this->problem()) {
            return $this->stop($problem);
        }
        $step === 'prepare' ? $this->prepare() : $this->finish();
        $this->info('OK');

        return self::SUCCESS;
    }

    private function problem(): ?string
    {
        $migrator = app('migrator');
        $files = array_keys($migrator->getMigrationFiles([database_path('migrations'), ...$migrator->paths()]));
        $ran = $migrator->getRepository()->getRan();
        if ($unknown = array_diff($ran, $files)) {
            return 'This data belongs to a newer version of InternMatch: '.implode(', ', array_slice($unknown, 0, 3));
        }
        if (array_diff($files, $ran)) {
            return 'The database is not up to date with this version.';
        }
        if (! User::where('role', Role::Admin)->where('status', AccountStatus::Active)->exists()) {
            return 'There is no active administrator in this data.';
        }

        return null;
    }

    private function prepare(): void
    {
        foreach (['jobs', 'job_batches', 'cache', 'cache_locks', 'sessions', 'password_reset_tokens', 'personal_access_tokens'] as $table) {
            if (Schema::hasTable($table)) {
                DB::table($table)->delete();
            }
        }
        DB::table('users')->update(['remember_token' => null]);
    }

    private function finish(): void
    {
        if (config('session.driver') === 'file') {
            // Session files belong to the replaced data. glob() skips .gitignore.
            File::delete(File::glob(config('session.files').'/*'));
        }
        $actor = User::where('email', (string) $this->option('actor-email'))->where('role', Role::Admin)->first();
        DB::table('audit_logs')->insert([
            'actor_id' => $actor?->id, 'program_id' => null,
            'action' => $this->option('for') === 'undo' ? 'backup.restore_undone' : 'backup.restored',
            'subject_type' => 'backup', 'subject_id' => 0,
            'changes' => json_encode(['backup' => $this->option('backup'), 'operation' => $this->option('operation')], JSON_THROW_ON_ERROR),
            'created_at' => now(), 'is_synthetic' => false,
        ]);
    }

    private function stop(string $message): int
    {
        $this->error($message);

        return self::FAILURE;
    }
}
