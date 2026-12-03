<?php

use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API Routes
|--------------------------------------------------------------------------
|
| Every endpoint lives under a version prefix (/api/v1, /api/v2, ...).
| Each version keeps its routes in routes/api/{version}.php and its
| controllers in App\Http\Controllers\Api\{Version}. To start a new
| version, add its routes file and register it here; older versions keep
| working unchanged until they are retired.
|
*/

Route::prefix('v1')
    ->name('api.v1.')
    ->group(base_path('routes/api/v1.php'));
