<?php

use App\Http\Middleware\EnsureAccountIsEnabled;
use App\Http\Middleware\EnsureActiveAccount;
use App\Http\Middleware\EnsureRole;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->statefulApi();
        // Production runs behind the Nginx TLS proxy: trust its X-Forwarded-* headers so Laravel sees HTTPS,
        // the client IP and the public host. TRUSTED_PROXIES is "*" or a comma-separated list; unset trusts none.
        if ($proxies = env('TRUSTED_PROXIES')) {
            $middleware->trustProxies(at: $proxies === '*' ? '*' : array_map('trim', explode(',', $proxies)));
        }
        $middleware->alias([
            'account.enabled' => EnsureAccountIsEnabled::class,
            'active' => EnsureActiveAccount::class,
            'role' => EnsureRole::class,
        ]);
        $middleware->redirectGuestsTo(fn (Request $request) => $request->is('manage/*') ? '/manage/login' : '/auth');
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
        // A missing record says so in plain words, never "No query results for model [...]".
        $exceptions->render(function (NotFoundHttpException $e, Request $request) {
            if (($request->is('api/*') || $request->expectsJson()) && $e->getPrevious() instanceof ModelNotFoundException) {
                return response()->json(['message' => 'This record was not found. It may have been removed, or it is not available to you.'], 404);
            }
        });
    })->create();
