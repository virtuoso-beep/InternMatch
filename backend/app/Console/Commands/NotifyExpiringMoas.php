<?php

namespace App\Console\Commands;

use App\Enums\MoaStatus;
use App\Enums\Role;
use App\Models\Moa;
use App\Models\User;
use App\Notifications\PortalNotification;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Spec §5: when an active MOA has 60 days or fewer left (Moa::EXPIRING_DAYS), notify the coordinators of the
 * programs it covers and every administrator. When it has expired, notify them again: students no longer see the
 * company. Once per agreement per recipient for each notice. A test agreement only notifies test accounts and a real
 * one only real accounts (Real data never mentions test data).
 */
class NotifyExpiringMoas extends Command
{
    protected $signature = 'internmatch:notify-expiring-moas';

    protected $description = 'Notify coordinators and administrators about agreements expiring within 60 days or just expired';

    /** Expired agreements older than this are not announced (no flood of old records on the first run). */
    private const EXPIRED_LOOKBACK_DAYS = 30;

    public function handle(): int
    {
        $sent = 0;
        // In-campus sites need no MOA; their placeholder record never triggers an alert.
        $offCampus = fn ($q) => $q->whereHas('hostEstablishment', fn ($h) => $h->where('in_campus', false));
        Moa::query()->where('status', MoaStatus::Active)->whereNull('archived_at')->where($offCampus)
            ->whereDate('expires_on', '>=', today())->whereDate('expires_on', '<=', today()->addDays(Moa::EXPIRING_DAYS))
            ->with(['hostEstablishment:id,name', 'programs:id,code'])->each(function (Moa $moa) use (&$sent) {
                if ($moa->statusOn() !== 'expiring') {
                    return;
                }
                $sent += $this->notify($moa, 'moa_expiring_id', 'Agreement expiring soon',
                    sprintf('Memorandum of Agreement %s with %s (%s) expires on %s.', $moa->reference_number, $moa->hostEstablishment?->name ?? 'a host establishment',
                        $moa->programs->pluck('code')->join(', '), $moa->expires_on->toFormattedDateString()));
            });
        Moa::query()->where('status', MoaStatus::Active)->whereNull('archived_at')->where($offCampus)
            ->whereDate('expires_on', '<', today())->whereDate('expires_on', '>=', today()->subDays(self::EXPIRED_LOOKBACK_DAYS))
            ->with(['hostEstablishment:id,name', 'programs:id,code'])->each(function (Moa $moa) use (&$sent) {
                $sent += $this->notify($moa, 'moa_expired_id', 'Agreement expired',
                    sprintf('Memorandum of Agreement %s with %s (%s) expired on %s. Students no longer see this company until a new agreement is added and approved.',
                        $moa->reference_number, $moa->hostEstablishment?->name ?? 'a host establishment',
                        $moa->programs->pluck('code')->join(', '), $moa->expires_on->toFormattedDateString()));
            });
        $this->info("Agreement notifications sent: {$sent}.");

        return self::SUCCESS;
    }

    private function notify(Moa $moa, string $key, string $title, string $message): int
    {
        $programIds = $moa->programs->pluck('id');
        $recipients = User::query()->where('role', Role::Admin)->where('is_synthetic', (bool) $moa->is_synthetic)->get()->concat(
            User::query()->where('role', Role::Coordinator)->where('is_synthetic', (bool) $moa->is_synthetic)
                ->whereHas('programs', fn ($p) => $p->whereIn('programs.id', $programIds))
                ->get());
        $sent = 0;
        foreach ($recipients->unique('id') as $user) {
            $already = DB::table('notifications')->where('notifiable_type', $user->getMorphClass())->where('notifiable_id', $user->id)
                ->where('data->'.$key, $moa->id)->exists();
            if ($already) {
                continue;
            }
            $user->notify(new PortalNotification($title, $message, [$key => $moa->id], (bool) $moa->is_synthetic));
            $sent++;
        }

        return $sent;
    }
}
