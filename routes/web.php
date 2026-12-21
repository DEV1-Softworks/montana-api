<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Web Routes
|--------------------------------------------------------------------------
|
| The web front end is the web app in pwa/, built into public/app. Its
| assets are served as static files; every other address under /app gets
| the app's index.html so the app's own router can handle it.
|
*/

// The app lives at /app/ with the trailing slash: its service worker only
// controls pages inside /app/, and without it the app wouldn't open offline.
// Laravel's URL helpers drop trailing slashes, hence the plain Location.
Route::get('/', fn () => redirect()->away(url('/app').'/'));

Route::get('/app/{path?}', function (Request $request, ?string $path = null) {
    if ($request->getPathInfo() === '/app') {
        $query = $request->getQueryString();

        return redirect()->away(url('/app').'/'.($query === null ? '' : '?'.$query), 301);
    }

    $index = public_path('app/index.html');

    abort_unless(File::isFile($index), 404);

    // Never cache the entry page for long: it names the current build's
    // assets, and the service worker decides when a new build takes over.
    return response(File::get($index), 200, [
        'Content-Type' => 'text/html; charset=UTF-8',
        'Cache-Control' => 'no-cache',
        // A tournament's public link (/app/t/...) is for the people it was
        // sent to: search engines are asked to leave it out of their results.
        ...(str_starts_with((string) $path, 't/') ? ['X-Robots-Tag' => 'noindex'] : []),
    ]);
})->where('path', '.*');
