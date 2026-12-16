<?php

use App\Models\IdempotencyKey;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// Keep the list of disposable (temporary) email domains up to date.
Schedule::command('disposable:update')->daily();

// Forget Idempotency-Keys older than IdempotencyKey::RETENTION_DAYS.
Schedule::command('model:prune', ['--model' => [IdempotencyKey::class]])->daily();

// Forget password reset links that expired without being used.
Schedule::command('auth:clear-resets')->daily();
