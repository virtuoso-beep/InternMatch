<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

/**
 * The website's side of testing and restoring backups. It only reads what the helper (deploy/restore.py) recorded
 * and leaves one request file for it; the website itself never touches the database server or Docker.
 */
class BackupOperations
{
    /** The helper looks for a request every minute. */
    private const HELPER_MINUTES = 3;

    /** The helper refuses an older request (REQUEST_MINUTES in deploy/restore.py). */
    private const REQUEST_MINUTES = 10;

    /** What a restore would remove, in the words the page shows. */
    private const COUNTED = [
        'users' => 'new accounts', 'student_enrollments' => 'student enrollments', 'placements' => 'placements',
        'time_logs' => 'time logs', 'journal_entries' => 'journal entries', 'requirement_submissions' => 'submitted requirements',
        'documents' => 'uploaded documents', 'evaluations' => 'evaluations', 'opportunities' => 'opportunities',
        'moas' => 'agreements', 'chat_messages' => 'chat messages',
    ];

    public function manifest(string $id): ?array
    {
        return preg_match('/^\d{8}T\d{6}Z-[a-f0-9]{8}$/', $id) ? $this->json($this->backups("{$id}/manifest.json")) : null;
    }

    /** @return array{ready: bool, seen_at: ?string, operation: ?array, waiting: ?array, undo: ?array} */
    public function status(): array
    {
        $operations = $this->operations();
        $latest = end($operations) ?: null;
        $seen = $this->json($this->backups('restores/helper.json'))['seen_at'] ?? null;
        $running = ($latest['status'] ?? null) === 'running';

        return [
            'ready' => $running || ($seen && Carbon::parse($seen)->gt(now()->subMinutes(self::HELPER_MINUTES))),
            'seen_at' => $seen,
            'operation' => $latest ? $this->visible($latest) : null,
            'waiting' => ($request = $this->waiting()) ? ['action' => $request['action'], 'backup_id' => $request['backup_id'], 'requested_at' => $request['requested_at']] : null,
            'undo' => $this->undoable($operations),
        ];
    }

    public function busy(): bool
    {
        $status = $this->status();

        return $status['waiting'] !== null || ($status['operation']['status'] ?? null) === 'running';
    }

    /** Records added after the backup (removed by a restore), and older records edited since (their edits are lost). */
    public function impact(array $manifest): array
    {
        $since = Carbon::parse($manifest['created_at'])->setTimezone(config('app.timezone'));
        $removed = [];
        $edited = 0;
        foreach (self::COUNTED as $table => $label) {
            if ($count = DB::table($table)->where('created_at', '>', $since)->count()) {
                $removed[] = ['label' => $label, 'count' => $count];
            }
            $edited += DB::table($table)->where('updated_at', '>', $since)->where('created_at', '<=', $since)->count();
        }

        return ['removed' => $removed, 'edited' => $edited];
    }

    public function request(User $actor, string $action, string $backupId, ?string $undoOf = null): void
    {
        $folder = storage_path('app/restore-requests');
        File::ensureDirectoryExists($folder);
        $temporary = $folder.'/'.Str::uuid().'.tmp';
        File::put($temporary, json_encode([
            'id' => now('UTC')->format('Ymd\tHis\z').'-'.Str::lower(Str::random(8)),
            'action' => $action, 'backup_id' => $backupId, 'undo_of' => $undoOf,
            'requested_by' => ['name' => $actor->name, 'email' => $actor->email],
            'requested_at' => now('UTC')->toIso8601String(),
        ], JSON_THROW_ON_ERROR));
        // The helper never sees a half-written request.
        File::move($temporary, $this->requestFile());
    }

    private function waiting(): ?array
    {
        $request = $this->json($this->requestFile());

        return $request && Carbon::parse($request['requested_at'])->gt(now()->subMinutes(self::REQUEST_MINUTES)) ? $request : null;
    }

    private function undoable(array $operations): ?array
    {
        foreach (array_reverse($operations) as $operation) {
            $undo = $operation['undo'] ?? null;
            if ($operation['action'] === 'restore' && $operation['status'] === 'completed' && $undo && ! $undo['closed'] && Carbon::parse($undo['expires_at'])->isFuture()) {
                return ['id' => $operation['id'], 'backup_id' => $operation['backup_id'], 'restored_at' => $operation['finished_at'], 'expires_at' => $undo['expires_at']];
            }
        }

        return null;
    }

    private function visible(array $operation): array
    {
        return array_intersect_key($operation, array_flip(['id', 'action', 'backup_id', 'status', 'phase', 'message', 'error', 'started_at', 'finished_at']))
            + ['requested_by' => $operation['requested_by']['name'] ?? null];
    }

    /** Oldest first: their names start with the time of the request. */
    private function operations(): array
    {
        $files = array_filter(glob($this->backups('restores/*.json')) ?: [], fn ($file) => basename($file) !== 'helper.json');
        sort($files);

        return array_values(array_filter(array_map(fn ($file) => $this->json($file), $files), fn ($item) => isset($item['id'], $item['action'], $item['status'])));
    }

    private function requestFile(): string
    {
        return storage_path('app/restore-requests/request.json');
    }

    private function backups(string $path): string
    {
        return storage_path('app/backups/'.$path);
    }

    private function json(string $file): ?array
    {
        $value = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;

        return is_array($value) ? $value : null;
    }
}
