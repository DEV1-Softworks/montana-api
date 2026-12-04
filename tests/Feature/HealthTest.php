<?php

namespace Tests\Feature;

use Tests\TestCase;

class HealthTest extends TestCase
{
    public function test_health_endpoint_reports_the_application_is_up(): void
    {
        $this->get('/up')->assertOk();
    }

    public function test_home_page_opens_the_web_app(): void
    {
        // The exact Location: assertRedirect() would ignore the trailing slash.
        $this->get('/')->assertFound()->assertHeader('Location', url('/app').'/');
    }
}
