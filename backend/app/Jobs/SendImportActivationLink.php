<?php

namespace App\Jobs;

use App\Models\User;
use App\Services\AccountActivation;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

/** E-mails one imported student's activation link, so a whole class can be imported without waiting for the mail server. */
class SendImportActivationLink implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public int $timeout = 60;

    public function __construct(public int $actorId, public int $userId, public string $importId, public string $studentId) {}

    public function backoff(): array
    {
        return [30, 120];
    }

    public function handle(): void
    {
        $user = User::find($this->userId);
        // The import may have been undone, or the student already has a working account.
        if ($user && $user->status->value === 'pending') {
            AccountActivation::issue(User::withTrashed()->findOrFail($this->actorId), $user);
        }
    }

    /** The import history shows which e-mail could not be sent; the coordinator can send it again. */
    public function failed(): void
    {
        DB::transaction(function () {
            $result = json_decode((string) DB::table('excel_imports')->where('id', $this->importId)->lockForUpdate()->value('result'), true);
            if (! $result) {
                return;
            }
            foreach ($result['rows'] as &$row) {
                if (($row['student_id'] ?? null) === $this->studentId && ($row['activation'] ?? null) === 'link_sent') {
                    $row['activation'] = 'email_failed';
                    $result['activation_links_sent']--;
                    $result['activation_email_failed']++;
                }
            }
            unset($row);
            DB::table('excel_imports')->where('id', $this->importId)->update(['result' => json_encode($result, JSON_THROW_ON_ERROR), 'updated_at' => now()]);
        });
    }
}
