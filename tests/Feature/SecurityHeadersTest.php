<?php

namespace Tests\Feature;

use App\Http\Middleware\SecurityHeaders;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class SecurityHeadersTest extends TestCase
{
    private const API_POLICY = "default-src 'none'; frame-ancestors 'none'";

    private const PAGE_POLICY = "frame-ancestors 'none'";

    private function assertSecurityHeaders(TestResponse $response, string $policy): void
    {
        $response
            ->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('Referrer-Policy', 'no-referrer')
            ->assertHeader('X-Frame-Options', 'DENY')
            ->assertHeader('Content-Security-Policy', $policy)
            ->assertHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    }

    public function test_api_answers_load_nothing_and_cannot_be_framed(): void
    {
        $answers = [
            'signed out' => $this->getJson('/api/v1/user')->assertUnauthorized(),
            'invalid' => $this->postJson('/api/v1/login', [])->assertStatus(400),
            'unknown address' => $this->getJson('/api/v1/nada')->assertNotFound(),
        ];

        foreach ($answers as $answer) {
            $this->assertSecurityHeaders($answer, self::API_POLICY);
            // Not over plain HTTP, where anyone on the way could remove it.
            $answer->assertHeaderMissing('Strict-Transport-Security');
        }
    }

    public function test_pages_refuse_frames_and_keep_their_own_styles(): void
    {
        $publicPath = sys_get_temp_dir().'/montana-headers-test-'.uniqid();
        File::makeDirectory($publicPath.'/app', recursive: true);
        File::put($publicPath.'/app/index.html', '<!DOCTYPE html><title>Montana</title>');
        $this->app->usePublicPath($publicPath);

        try {
            $pages = [
                'the web app' => $this->get('/app/registro')->assertOk(),
                'a redirect' => $this->get('/')->assertRedirect(),
                'an error page' => $this->get('/nada')->assertNotFound(),
                'the health check' => $this->get('/up')->assertOk(),
            ];
        } finally {
            File::deleteDirectory($publicPath);
        }

        foreach ($pages as $page) {
            $this->assertStringStartsWith('text/html', (string) $page->headers->get('Content-Type'));
            $this->assertSecurityHeaders($page, self::PAGE_POLICY);
        }
    }

    public function test_over_https_browsers_are_told_to_keep_using_it(): void
    {
        $this->assertSame(31536000, SecurityHeaders::HSTS_MAX_AGE);

        $this->getJson('https://localhost/api/v1/user')
            ->assertUnauthorized()
            ->assertHeader('Strict-Transport-Security', 'max-age=31536000');
    }

    public function test_the_maintenance_page_has_them_too(): void
    {
        $this->app->maintenanceMode()->activate([]);

        try {
            $response = $this->getJson('/api/v1/user')->assertServiceUnavailable();
        } finally {
            $this->app->maintenanceMode()->deactivate();
        }

        $this->assertSecurityHeaders($response, self::API_POLICY);
    }

    public function test_a_response_keeps_a_header_it_already_has(): void
    {
        Route::get('/con-su-politica', fn () => response()->json([])
            ->header('Content-Security-Policy', "default-src 'self'"));

        $response = $this->getJson('/con-su-politica')
            ->assertOk()
            ->assertHeader('Content-Security-Policy', "default-src 'self'");

        $response->assertHeader('X-Frame-Options', 'DENY');
    }

    public function test_files_in_storage_are_not_served_or_uploaded(): void
    {
        $this->assertFalse(Route::has('storage.local'));
        $this->assertFalse(Route::has('storage.local.upload'));

        $this->get('/storage/notas.txt')->assertNotFound();
        $this->put('/storage/notas.txt', ['file' => 'hola'])->assertNotFound();
    }
}
