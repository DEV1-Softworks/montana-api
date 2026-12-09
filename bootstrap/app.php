<?php

use App\Http\Middleware\HandleIdempotencyKey;
use App\Http\Middleware\SecurityHeaders;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        apiPrefix: 'api',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // First, so its headers reach every response, those of the other
        // middleware included (e.g. maintenance mode).
        $middleware->prepend(SecurityHeaders::class);

        $middleware->throttleApi();

        $middleware->alias([
            'idempotent' => HandleIdempotencyKey::class,
        ]);

        // This is a token-based API: unauthenticated requests get a 401 JSON
        // response instead of a redirect to a (non-existent) login page.
        $middleware->redirectGuestsTo(fn (Request $request) => null);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request, Throwable $e) => $request->is('api/*') || $request->expectsJson()
        );
    })->create();
