<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class BackupRestoreTest extends TestCase
{
    use LazilyRefreshDatabase;

    private const BACKUP = '20261226T100000Z-0a1b2c3d';

    private string $storage;

    private string $original;

    protected function setUp(): void
    {
        parent::setUp();
        // Never the real backups folder: the helper on this computer reads requests from it.
        $this->original = $this->app->storagePath();
        $this->storage = sys_get_temp_dir().'/internmatch-restore-'.uniqid();
        File::ensureDirectoryExists($this->storage.'/app/backups/restores');
        $this->app->useStoragePath($this->storage);
    }

    protected function tearDown(): void
    {
        $this->app->useStoragePath($this->original);
        File::deleteDirectory($this->storage);
        parent::tearDown();
    }

    private function backup(array $changes = []): void
    {
        $this->write('backups/'.self::BACKUP.'/manifest.json', [...[
            'id' => self::BACKUP, 'status' => 'completed', 'created_at' => now()->subDay()->toIso8601String(),
            'verified_at' => now()->subHour()->toIso8601String(), 'files' => [],
        ], ...$changes]);
    }

    private function helperIsRunning(int $minutesAgo = 0): void
    {
        $this->write('backups/restores/helper.json', ['seen_at' => now()->subMinutes($minutesAgo)->toIso8601String()]);
    }

    private function operation(array $changes = []): void
    {
        $operation = [...[
            'id' => '20261227t010101z-aaaaaaaa', 'action' => 'restore', 'backup_id' => self::BACKUP, 'status' => 'completed',
            'requested_by' => ['name' => 'Admin', 'email' => 'private@example.test'], 'started_at' => now()->toIso8601String(),
            'finished_at' => now()->toIso8601String(), 'live' => 'secret_database',
            'undo' => ['database' => 'internmatch_undo_000000000000', 'expires_at' => now()->addDays(7)->toIso8601String(), 'closed' => false],
        ], ...$changes];
        $this->write("backups/restores/{$operation['id']}.json", $operation);
    }

    private function write(string $path, array $value): void
    {
        File::ensureDirectoryExists(dirname("{$this->storage}/app/{$path}"));
        File::put("{$this->storage}/app/{$path}", json_encode($value));
    }

    private function asAdmin(): User
    {
        $admin = User::factory()->withRole(Role::Admin)->create(['password' => 'Correct-Horse-9']);
        $this->actingAs($admin, 'web');

        return $admin;
    }

    private function requested(): ?array
    {
        $file = $this->storage.'/app/restore-requests/request.json';

        return is_file($file) ? json_decode(file_get_contents($file), true) : null;
    }

    private function restoreInput(array $changes = []): array
    {
        return [...['action' => 'restore', 'backup_id' => self::BACKUP, 'password' => 'Correct-Horse-9', 'confirmation' => 'RESTORE'], ...$changes];
    }

    public function test_only_administrators_can_start_anything(): void
    {
        $this->backup();
        $this->helperIsRunning();
        foreach ([Role::Student, Role::Supervisor, Role::Dean] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create(['password' => 'Correct-Horse-9']), 'web');
            $this->postJson('/api/v1/backup-operations', $this->restoreInput())->assertForbidden();
            $this->getJson('/api/v1/backups/'.self::BACKUP.'/impact')->assertForbidden();
        }
        $this->assertNull($this->requested());
    }

    public function test_a_restore_needs_the_password_and_the_word(): void
    {
        $this->backup();
        $this->helperIsRunning();
        $admin = $this->asAdmin();
        $this->postJson('/api/v1/backup-operations', $this->restoreInput(['password' => 'wrong']))->assertUnprocessable()->assertJsonValidationErrors('password');
        $this->postJson('/api/v1/backup-operations', $this->restoreInput(['confirmation' => 'restore']))->assertUnprocessable()->assertJsonValidationErrors('confirmation');
        $this->assertNull($this->requested());

        $this->postJson('/api/v1/backup-operations', $this->restoreInput())->assertAccepted()->assertJsonPath('data.waiting.action', 'restore');
        $request = $this->requested();
        $this->assertSame(['restore', self::BACKUP, $admin->email], [$request['action'], $request['backup_id'], $request['requested_by']['email']]);
        $this->assertMatchesRegularExpression('/^[a-z0-9-]{8,64}$/', $request['id']);
        $this->assertStringNotContainsString('Correct-Horse-9', json_encode($request));
        $this->assertSame(1, DB::table('audit_logs')->where('action', 'backup.restore_requested')->where('actor_id', $admin->id)->count());

        // One at a time.
        $this->postJson('/api/v1/backup-operations', $this->restoreInput())->assertConflict();
    }

    public function test_nothing_starts_without_the_helper_or_a_tested_backup(): void
    {
        $this->asAdmin();
        $this->backup();
        $this->postJson('/api/v1/backup-operations', $this->restoreInput())->assertConflict();
        $this->helperIsRunning(minutesAgo: 10);
        $this->postJson('/api/v1/backup-operations', $this->restoreInput())->assertConflict();
        $this->helperIsRunning();
        $this->backup(['verified_at' => null]);
        $this->postJson('/api/v1/backup-operations', $this->restoreInput())->assertConflict();
        $this->backup(['status' => 'failed']);
        $this->postJson('/api/v1/backup-operations', ['action' => 'test', 'backup_id' => self::BACKUP])->assertConflict();
        $this->postJson('/api/v1/backup-operations', ['action' => 'test', 'backup_id' => '../../.env'])->assertNotFound();
        $this->assertNull($this->requested());

        $this->backup(['verified_at' => null]);
        $this->postJson('/api/v1/backup-operations', ['action' => 'test', 'backup_id' => self::BACKUP])->assertAccepted();
    }

    public function test_the_page_counts_what_a_restore_would_remove(): void
    {
        $this->travel(-3)->days();
        $older = User::factory()->create();
        $admin = $this->asAdmin();
        $this->travelBack();
        $this->backup();
        User::factory()->count(2)->create();
        $older->update(['name' => 'Changed Name']);
        $this->getJson('/api/v1/backups/'.self::BACKUP.'/impact')->assertOk()
            ->assertJsonPath('data.removed', [['label' => 'new accounts', 'count' => 2]])
            ->assertJsonPath('data.edited', 1);
        $this->assertNotNull($admin);
    }

    public function test_the_last_restore_can_be_undone_until_it_expires(): void
    {
        $this->asAdmin();
        $this->helperIsRunning();
        $undo = ['action' => 'undo', 'restore_id' => '20261227t010101z-aaaaaaaa', 'password' => 'Correct-Horse-9', 'confirmation' => 'UNDO'];
        $this->operation(['undo' => ['database' => 'x', 'expires_at' => now()->subMinute()->toIso8601String(), 'closed' => false]]);
        $this->postJson('/api/v1/backup-operations', $undo)->assertConflict();
        $this->operation();
        $response = $this->getJson('/api/v1/backup-status')->assertOk()->assertJsonPath('restore.undo.backup_id', self::BACKUP);
        $this->assertStringNotContainsString('secret_database', $response->getContent());
        $this->assertStringNotContainsString('private@example.test', $response->getContent());
        $this->postJson('/api/v1/backup-operations', [...$undo, 'restore_id' => 'another'])->assertConflict();
        $this->postJson('/api/v1/backup-operations', $undo)->assertAccepted();
        $this->assertSame('20261227t010101z-aaaaaaaa', $this->requested()['undo_of']);
    }

    public function test_the_restore_step_checks_the_data_and_clears_what_must_not_return(): void
    {
        $database = DB::getDatabaseName();
        $prepare = fn (string $name) => $this->artisan('internmatch:restore-step', ['step' => 'prepare', '--expect-database' => $name]);
        $prepare('another_database')->assertFailed();
        $prepare($database)->expectsOutputToContain('no active administrator')->assertFailed();

        $admin = User::factory()->withRole(Role::Admin)->create(['remember_token' => 'old']);
        DB::table('jobs')->insert(['queue' => 'default', 'payload' => '{}', 'attempts' => 0, 'available_at' => 0, 'created_at' => 0]);
        $prepare($database)->assertSuccessful();
        $this->assertSame(0, DB::table('jobs')->count());
        $this->assertNull($admin->fresh()->remember_token);

        config(['session.driver' => 'file', 'session.files' => $this->storage.'/sessions']);
        File::ensureDirectoryExists($this->storage.'/sessions');
        File::put($this->storage.'/sessions/someone', 'signed in');
        $this->artisan('internmatch:restore-step', ['step' => 'finish', '--expect-database' => $database, '--for' => 'restore', '--backup' => self::BACKUP, '--operation' => 'x', '--actor-email' => $admin->email])->assertSuccessful();
        $this->assertFileDoesNotExist($this->storage.'/sessions/someone');
        $this->assertSame($admin->id, DB::table('audit_logs')->where('action', 'backup.restored')->value('actor_id'));

        DB::table('migrations')->insert(['migration' => '2099_01_01_000000_from_the_future', 'batch' => 99]);
        $prepare($database)->expectsOutputToContain('newer version')->assertFailed();
    }
}
