<?php

namespace Tests\Unit\Enums;

use App\Enums\TournamentFormat;
use PHPUnit\Framework\TestCase;

/**
 * The codes are part of the API (the README lists them, and the app keeps
 * the same list): changing one changes how saved tournaments are played.
 */
class TournamentFormatTest extends TestCase
{
    public function test_formats(): void
    {
        $this->assertSame(
            ['SingleRoundRobin' => 1, 'DoubleRoundRobin' => 2],
            array_column(TournamentFormat::cases(), 'value', 'name')
        );
    }
}
