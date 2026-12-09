<?php

/*
| Router for `php artisan serve` (PHP's built-in web server), used instead of
| Laravel's default one so the built web app behaves as it will in production:
|
| - Only real files are served directly. Directories such as public/app go
|   to Laravel, which adds the trailing slash the service worker needs.
| - The built-in server reports a directory's index.html as the running
|   script (e.g. /app/index.html for /app/registro), which would make
|   Laravel route /registro instead. Point it back at index.php.
*/

$publicPath = getcwd();

$uri = urldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?? '');

if ($uri !== '/' && is_file($publicPath.$uri)) {
    return false;
}

$_SERVER['SCRIPT_FILENAME'] = $publicPath.DIRECTORY_SEPARATOR.'index.php';
$_SERVER['SCRIPT_NAME'] = '/index.php';
$_SERVER['PHP_SELF'] = '/index.php';
unset($_SERVER['PATH_INFO']);

require_once $publicPath.'/index.php';
