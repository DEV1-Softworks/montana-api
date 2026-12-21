<?php

namespace Tests\Feature;

use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class PwaTest extends TestCase
{
    private string $publicPath;

    protected function setUp(): void
    {
        parent::setUp();

        $this->publicPath = sys_get_temp_dir().'/montana-pwa-test-'.uniqid();
        File::makeDirectory($this->publicPath);
        $this->app->usePublicPath($this->publicPath);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->publicPath);

        parent::tearDown();
    }

    private function buildApp(): void
    {
        File::makeDirectory($this->publicPath.'/app');
        File::put($this->publicPath.'/app/index.html', '<!DOCTYPE html><title>Montana</title>');
    }

    /**
     * Request exactly this path. The usual test helpers drop a trailing
     * slash, and here /app and /app/ must be told apart.
     */
    private function visit(string $path): TestResponse
    {
        $response = $this->app->make(Kernel::class)->handle(Request::create(url('/').$path));

        return TestResponse::fromBaseResponse($response);
    }

    public function test_every_address_in_the_app_gets_the_app_entry_page(): void
    {
        $this->buildApp();

        foreach (['/app/', '/app/login', '/app/teams/12?tab=players'] as $path) {
            $response = $this->visit($path)
                ->assertOk()
                ->assertHeader('Content-Type', 'text/html; charset=UTF-8');

            $this->assertSame('<!DOCTYPE html><title>Montana</title>', $response->getContent(), $path);
            $this->assertStringContainsString('no-cache', (string) $response->headers->get('Cache-Control'));
        }
    }

    public function test_search_engines_are_asked_to_leave_public_links_out(): void
    {
        $this->buildApp();

        $this->visit('/app/t/'.str_repeat('a', 32))->assertOk()->assertHeader('X-Robots-Tag', 'noindex');

        foreach (['/app/', '/app/login', '/app/teams/12'] as $path) {
            $this->visit($path)->assertOk()->assertHeaderMissing('X-Robots-Tag');
        }
    }

    public function test_the_app_address_keeps_its_trailing_slash(): void
    {
        // Pages outside /app/ are outside the service worker's scope, so the
        // app would not open offline from them.
        $this->visit('/app')
            ->assertMovedPermanently()
            ->assertHeader('Location', url('/app').'/');

        $this->visit('/app?invite=abc')
            ->assertMovedPermanently()
            ->assertHeader('Location', url('/app').'/?invite=abc');
    }

    public function test_it_is_not_found_until_the_app_is_built(): void
    {
        $this->visit('/app/')->assertNotFound();
    }
}
