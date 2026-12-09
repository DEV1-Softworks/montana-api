<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Looking someone up by email tells whether that email has an account.
     * People type each email, so this is plenty for them, and it keeps
     * scripts from checking lists of emails.
     */
    public const USER_LOOKUPS_PER_MINUTE = 10;

    /**
     * Sign-in attempts in a minute for one email from one IP address:
     * enough for someone mistyping their password, too few to guess it.
     * Every attempt counts, right password or not.
     */
    public const LOGIN_ATTEMPTS_PER_MINUTE = 5;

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
        RateLimiter::for('api', function (Request $request) {
            return Limit::perMinute(60)->by($request->user()?->id ?: $request->ip());
        });

        RateLimiter::for('user-lookup', function (Request $request) {
            return Limit::perMinute(self::USER_LOOKUPS_PER_MINUTE)
                ->by($request->user()?->id ?: $request->ip())
                ->response(fn (Request $request, array $headers) => response()->json([
                    'success' => false,
                    'message' => 'Hiciste demasiadas búsquedas. Espera un minuto e inténtalo de nuevo.',
                ], 429, $headers));
        });

        RateLimiter::for('login', function (Request $request) {
            // The same email typed with different capitals is the same account.
            $email = $request->input('email');
            $email = is_string($email) ? Str::lower(trim($email)) : '';

            return Limit::perMinute(self::LOGIN_ATTEMPTS_PER_MINUTE)
                ->by($email.'|'.$request->ip())
                ->response(fn (Request $request, array $headers) => response()->json([
                    'success' => false,
                    'message' => 'Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.',
                ], 429, $headers));
        });
    }
}
