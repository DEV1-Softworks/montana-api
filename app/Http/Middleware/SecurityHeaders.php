<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Security headers on every response Laravel sends: the API's JSON, error
 * pages, redirects, and the web app's page for addresses such as
 * /app/register. A response that already has one of these headers keeps it.
 *
 * Files the web server answers itself, such as /app/ and the app's assets,
 * don't pass through here: see the README's Deployment section.
 */
class SecurityHeaders
{
    /** How long browsers keep using only HTTPS: a year, in seconds. */
    public const HSTS_MAX_AGE = 31536000;

    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        $headers = [
            // Browsers must go by the Content-Type and never guess: the
            // API's JSON can't be run as a page or a script.
            'X-Content-Type-Options' => 'nosniff',
            // Leaving Montana, for example to Google Maps, doesn't tell the
            // other site which page you were on, such as /app/leagues/3.
            'Referrer-Policy' => 'no-referrer',
            // No other site may show Montana inside a frame and trick people
            // into tapping it: this for older browsers, frame-ancestors in
            // the policy below for current ones.
            'X-Frame-Options' => 'DENY',
            'Content-Security-Policy' => $this->isHtml($response)
                // The web app's page brings its own policy in a <meta> tag
                // (pwa/build/contentSecurityPolicy.ts). Laravel's error
                // pages have inline styles, so pages only refuse frames.
                ? "frame-ancestors 'none'"
                // Everything else, such as JSON, loads nothing at all.
                : "default-src 'none'; frame-ancestors 'none'",
            // Features Montana doesn't use, off for anything that gets in.
            'Permissions-Policy' => 'camera=(), microphone=(), geolocation=(), payment=()',
        ];

        // Only over HTTPS, where it can't be stripped on the way.
        if ($request->isSecure()) {
            $headers['Strict-Transport-Security'] = 'max-age='.self::HSTS_MAX_AGE;
        }

        foreach ($headers as $name => $value) {
            if (! $response->headers->has($name)) {
                $response->headers->set($name, $value);
            }
        }

        return $response;
    }

    private function isHtml(Response $response): bool
    {
        return str_starts_with((string) $response->headers->get('Content-Type'), 'text/html');
    }
}
