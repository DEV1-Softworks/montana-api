<?php

namespace Tests\Feature;

use Tests\TestCase;

class HealthTest extends TestCase
{
    public function test_health_endpoint_reports_the_application_is_up(): void
    {
        $this->get('/up')->assertOk();
    }

    public function test_home_page_loads(): void
    {
        $this->get('/')->assertOk();
    }
}
