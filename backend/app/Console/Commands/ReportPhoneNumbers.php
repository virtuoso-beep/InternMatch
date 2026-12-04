<?php

namespace App\Console\Commands;

use App\Support\PhoneNumber;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Read-only check of the phone numbers already saved: which ones break the rules and which personal
 * numbers are shared by more than one account. It changes nothing. Numbers are shown masked (last 4
 * digits only) because they are personal data.
 */
class ReportPhoneNumbers extends Command
{
    protected $signature = 'internmatch:phone-numbers {--include-synthetic : Also list test records}';

    protected $description = 'Report saved phone numbers that are invalid or used by more than one account (read-only)';

    public function handle(): int
    {
        $synthetic = (bool) $this->option('include-synthetic');
        $mask = fn (?string $n) => $n === null ? '' : str_repeat('*', max(0, strlen($n) - 4)).substr($n, -4);

        $profiles = DB::table('user_profiles')->join('users', 'users.id', '=', 'user_profiles.user_id')
            ->whereNotNull('user_profiles.contact_number')->where('user_profiles.contact_number', '!=', '')
            ->when(! $synthetic, fn ($q) => $q->where('users.is_synthetic', false))
            ->get(['users.id', 'users.role', 'user_profiles.contact_number']);
        $invalidProfiles = $profiles->filter(fn ($row) => ! PhoneNumber::isMobile(PhoneNumber::normalize($row->contact_number)));
        // Valid numbers saved in another format (for example +63 or with spaces) before the rule existed.
        $unformatted = $profiles->filter(fn ($row) => PhoneNumber::isMobile(PhoneNumber::normalize($row->contact_number))
            && PhoneNumber::normalize($row->contact_number) !== $row->contact_number);
        $sharedProfiles = $profiles->filter(fn ($row) => PhoneNumber::isMobile(PhoneNumber::normalize($row->contact_number)))
            ->groupBy(fn ($row) => PhoneNumber::normalize($row->contact_number))->filter(fn ($group) => $group->count() > 1);

        $hosts = DB::table('host_establishments')->whereNotNull('contact_number')->where('contact_number', '!=', '')
            ->when(! $synthetic, fn ($q) => $q->where('is_synthetic', false))
            ->get(['id', 'name', 'contact_number']);
        $invalidHosts = $hosts->filter(function ($row) {
            $n = PhoneNumber::normalize($row->contact_number);

            return ! PhoneNumber::isMobile($n) && ! PhoneNumber::isLandline($n);
        });
        $sharedHosts = $hosts->groupBy(fn ($row) => PhoneNumber::normalize($row->contact_number))->filter(fn ($group) => $group->count() > 1);

        $this->info('Personal numbers (account profiles): '.$profiles->count().' saved');
        $this->line('  Not a valid 09 mobile number: '.$invalidProfiles->count());
        foreach ($invalidProfiles->take(50) as $row) {
            $this->line("    user #{$row->id} ({$row->role}) {$mask($row->contact_number)}");
        }
        $this->line('  Valid, but saved as +63 or with spaces (shown as 09... when next edited): '.$unformatted->count());
        $this->line('  Numbers used by more than one account: '.$sharedProfiles->count());
        foreach ($sharedProfiles->take(50) as $number => $group) {
            $this->line('    '.$mask((string) $number).' used by users #'.$group->pluck('id')->join(', #'));
        }

        $this->info('Company numbers (host establishments): '.$hosts->count().' saved');
        $this->line('  Not a valid mobile or landline: '.$invalidHosts->count());
        foreach ($invalidHosts->take(50) as $row) {
            $this->line("    host #{$row->id} {$row->name}: {$mask($row->contact_number)}");
        }
        $this->line('  Numbers listed by more than one company (allowed, shown for review): '.$sharedHosts->count());
        foreach ($sharedHosts->take(50) as $number => $group) {
            $this->line('    '.$mask((string) $number).' listed by hosts #'.$group->pluck('id')->join(', #'));
        }
        $this->comment('Nothing was changed. Fix numbers through the profile or company forms so the owner sees the change.');

        return self::SUCCESS;
    }
}
