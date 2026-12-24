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
     * Requests in a minute for one signed-in user, on all their devices.
     * The web app asks for up to 7 things to draw a screen, and sends in a
     * row what was saved without signal, so this leaves room for someone
     * moving fast between screens. What is worth guarding more closely has
     * a smaller limit of its own, below.
     */
    public const API_REQUESTS_PER_MINUTE = 300;

    /**
     * Requests in a minute from one IP address without a session: signing
     * in, registering, a public link or a team's calendar, which take a
     * request or two each.
     */
    public const GUEST_API_REQUESTS_PER_MINUTE = 60;

    /**
     * Looking someone up by email tells whether that email has an account.
     * People type each email, so this is plenty for them, and it keeps
     * scripts from checking lists of emails.
     */
    public const USER_LOOKUPS_PER_MINUTE = 10;

    /**
     * An invitation shows on the home screen of whoever gets it, with a
     * team name the captain chose. A captain invites the people they just
     * looked up, so as many as lookups is plenty, and it keeps scripts
     * from inviting everyone.
     */
    public const TEAM_INVITATIONS_PER_MINUTE = 10;

    /**
     * Sign-in attempts in a minute for one email from one IP address:
     * enough for someone mistyping their password, too few to guess it.
     * Every attempt counts, right password or not.
     */
    public const LOGIN_ATTEMPTS_PER_MINUTE = 5;

    /**
     * Requests for a password reset link in a minute from one IP address.
     * People at a venue may share one, so it leaves room for several.
     */
    public const PASSWORD_LINKS_PER_MINUTE = 10;

    /**
     * Requests for a password reset link in an hour for one email, from
     * anywhere, so nobody can fill someone's inbox with them.
     */
    public const PASSWORD_LINKS_PER_EMAIL_PER_HOUR = 5;

    /**
     * Times in a minute that a signed-in user may be asked for the password
     * they have, to change it or to delete their account: enough for someone
     * mistyping it, too few for whoever found a phone signed in to guess it.
     */
    public const PASSWORD_CHECKS_PER_MINUTE = 5;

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
            $user = $request->user();

            $limit = null === $user
                ? Limit::perMinute(self::GUEST_API_REQUESTS_PER_MINUTE)->by('ip:'.$request->ip())
                : Limit::perMinute(self::API_REQUESTS_PER_MINUTE)->by('user:'.$user->getAuthIdentifier());

            return $limit->response(fn (Request $request, array $headers) => response()->json([
                'success' => false,
                'message' => 'Hiciste demasiadas solicitudes. Espera un minuto e inténtalo de nuevo.',
            ], 429, $headers));
        });

        RateLimiter::for('user-lookup', function (Request $request) {
            return Limit::perMinute(self::USER_LOOKUPS_PER_MINUTE)
                ->by($request->user()?->id ?: $request->ip())
                ->response(fn (Request $request, array $headers) => response()->json([
                    'success' => false,
                    'message' => 'Hiciste demasiadas búsquedas. Espera un minuto e inténtalo de nuevo.',
                ], 429, $headers));
        });

        RateLimiter::for('team-invitations', function (Request $request) {
            return Limit::perMinute(self::TEAM_INVITATIONS_PER_MINUTE)
                ->by('team-invitations:'.($request->user()?->id ?: $request->ip()))
                ->response(fn (Request $request, array $headers) => response()->json([
                    'success' => false,
                    'message' => 'Enviaste demasiadas invitaciones. Espera un minuto e inténtalo de nuevo.',
                ], 429, $headers));
        });

        RateLimiter::for('login', function (Request $request) {
            return Limit::perMinute(self::LOGIN_ATTEMPTS_PER_MINUTE)
                ->by($this->emailIn($request).'|'.$request->ip())
                ->response(fn (Request $request, array $headers) => response()->json([
                    'success' => false,
                    'message' => 'Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.',
                ], 429, $headers));
        });

        RateLimiter::for('password-check', function (Request $request) {
            return Limit::perMinute(self::PASSWORD_CHECKS_PER_MINUTE)
                ->by('password-check:'.($request->user()?->id ?: $request->ip()))
                ->response(fn (Request $request, array $headers) => response()->json([
                    'success' => false,
                    'message' => 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.',
                ], 429, $headers));
        });

        RateLimiter::for('password-forgot', function (Request $request) {
            $response = fn (Request $request, array $headers) => response()->json([
                'success' => false,
                'message' => 'Pediste demasiados enlaces. Espera un rato e inténtalo de nuevo.',
            ], 429, $headers);

            $limits = [
                Limit::perMinute(self::PASSWORD_LINKS_PER_MINUTE)->by('ip:'.$request->ip())->response($response),
            ];

            // Without an email the request is turned down, not counted for anyone.
            if ('' !== $email = $this->emailIn($request)) {
                $limits[] = Limit::perHour(self::PASSWORD_LINKS_PER_EMAIL_PER_HOUR)->by('email:'.$email)->response($response);
            }

            return $limits;
        });
    }

    /**
     * The email in a request, or '' without one. The same email typed with
     * different capitals is the same account.
     */
    private function emailIn(Request $request): string
    {
        $email = $request->input('email');

        return is_string($email) ? Str::lower(trim($email)) : '';
    }
}
