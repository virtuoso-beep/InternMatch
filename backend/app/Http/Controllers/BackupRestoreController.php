<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Services\Audit;
use App\Services\BackupOperations;
use Illuminate\Http\Request;

/** Administrators test a backup, restore it, or undo the last restore. The helper on the host does the work. */
class BackupRestoreController extends Controller
{
    public function __construct(private BackupOperations $operations) {}

    public function impact(Request $request, string $backup)
    {
        $this->adminOnly($request);

        return response()->json(['data' => $this->operations->impact($this->completed($backup))], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request)
    {
        $this->adminOnly($request);
        $data = $request->validate(['action' => 'required|in:test,restore,undo']);
        $changesData = $data['action'] !== 'test';
        if ($changesData) {
            $word = $data['action'] === 'restore' ? 'RESTORE' : 'UNDO';
            $request->validate(
                ['password' => 'required|current_password:web', 'confirmation' => "required|in:{$word}"],
                ['password.current_password' => 'This is not your password.', 'confirmation.in' => "Type {$word} to continue."],
            );
        }
        $status = $this->operations->status();
        abort_unless($status['ready'], 409, 'The restore helper is not running on the server, so nothing was started.');
        abort_if($this->operations->busy(), 409, 'Another backup operation is waiting or running.');

        $undoOf = null;
        if ($data['action'] === 'undo') {
            abort_unless($status['undo'], 409, 'There is no restore to undo.');
            // The page says which restore it shows, so a newer one is never undone by mistake.
            abort_unless($request->input('restore_id') === $status['undo']['id'], 409, 'The last restore has changed. Reload the page.');
            ['id' => $undoOf, 'backup_id' => $backupId] = $status['undo'];
        } else {
            $backupId = (string) $request->validate(['backup_id' => 'required|string'])['backup_id'];
            $manifest = $this->completed($backupId);
            abort_if($changesData && empty($manifest['verified_at']), 409, 'Test this backup before restoring it.');
        }
        Audit::record($request->user(), "backup.{$data['action']}_requested", $request->user(), ['backup' => $backupId]);
        $this->operations->request($request->user(), $data['action'], $backupId, $undoOf);

        return response()->json(['data' => $this->operations->status()], 202);
    }

    private function completed(string $backup): array
    {
        $manifest = $this->operations->manifest($backup);
        abort_if($manifest === null, 404, 'This backup was not found.');
        abort_unless(($manifest['status'] ?? null) === 'completed', 409, 'This backup is not complete.');

        return $manifest;
    }

    private function adminOnly(Request $request): void
    {
        abort_unless($request->user()->hasPermission(Permission::ManageSystem), 403);
    }
}
