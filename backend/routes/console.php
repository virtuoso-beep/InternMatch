<?php

use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Services\ChatAccess;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schedule;

Schedule::command('internmatch:refresh-monitoring')->hourly()->withoutOverlapping();
// Recommendation lists stay current on their own (missing, skills or internships changed, or the choices changed).
Schedule::command('internmatch:refresh-recommendations')->everyTenMinutes()->withoutOverlapping();

Artisan::command('internmatch:sync-chat', function () {
    StudentEnrollment::each(fn ($e) => ChatAccess::ensure($e));
    Placement::each(fn ($p) => ChatAccess::ensure($p->studentEnrollment, $p));
    $this->info('Enrollment and approved deployment conversations synchronized. No messages sent.');
});

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::call(fn () => DB::table('import_credential_handoffs')->where('expires_at', '<=', now())->whereNotNull('encrypted_credentials')->update(['encrypted_credentials' => null]))->everyMinute()->name('expire-import-credentials')->withoutOverlapping();
Schedule::command('internmatch:notify-expiring-moas')->dailyAt('07:00')->withoutOverlapping();
Schedule::command('internmatch:send-reminders')->dailyAt('07:00')->timezone(config('internmatch.timezone', 'Asia/Manila'))->withoutOverlapping();
// A semester stays current until the next one has begun; then its records move to History (nothing is deleted).
Schedule::command('internmatch:advance-terms')->dailyAt('00:10')->withoutOverlapping();
// The real model learns from new coordinator judgments once there are enough of them (30 suitable, 30 not suitable).
Schedule::command('ml:retrain --if-new-judgments')->dailyAt('01:30')->withoutOverlapping();
// Automatic openings follow the company slots and the semesters that are open (carry-forward, then sync).
Schedule::command('internmatch:sync-openings')->hourly()->withoutOverlapping();
