<?php

namespace App\Providers;

use App\Enums\Permission;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\ChatAccess;
use App\Support\SyntheticData;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Notifications\Events\NotificationSent;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\ServiceProvider;
use Laravel\Sanctum\Sanctum;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        if (config('app.force_https')) {
            URL::forceScheme('https');
        }
        // "Test data" switch on: what the coordinator adds (students, accounts, enrollments, companies, agreements,
        // opportunities) is saved as test data; with the switch off it is real. Actions on existing records are unchanged.
        foreach ([User::class, Student::class, StudentEnrollment::class, HostEstablishment::class, Moa::class, Opportunity::class] as $class) {
            $class::creating(function ($model) {
                if (SyntheticData::savingAsTest()) {
                    $model->is_synthetic = true;
                }
            });
        }
        Event::listen(NotificationSent::class, function ($event) {
            $actor = request()->user();
            if ($event->channel === 'database' && $event->response instanceof Model
                && (SyntheticData::savingAsTest() || ($actor && $actor->is_synthetic) || (bool) $event->notifiable->is_synthetic)) {
                DB::table('notifications')->where('id', $event->response->getKey())->update(['is_synthetic' => true]);
            }
        });
        StudentEnrollment::created(fn ($enrollment) => ChatAccess::ensure($enrollment));
        Placement::saved(fn ($placement) => ChatAccess::ensure($placement->studentEnrollment, $placement));
        // This first-party SPA uses sessions only; no personal access tokens are issued.
        Sanctum::getAccessTokenFromRequestUsing(fn (): null => null);

        foreach (Permission::cases() as $permission) {
            Gate::define($permission->value, fn (User $user): bool => $user->hasPermission($permission));
        }

        RateLimiter::for('login', fn (Request $request): array => [
            Limit::perMinute(30)->by('ip:'.$request->ip())->response(fn (Request $request, array $headers) => response()->json([
                'message' => 'Too many sign-in attempts. Please wait before trying again.',
                'retry_after' => (int) ($headers['Retry-After'] ?? 60),
            ], 429, $headers)),
        ]);
    }
}
