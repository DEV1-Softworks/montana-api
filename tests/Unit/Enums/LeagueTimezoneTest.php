<?php

namespace Tests\Unit\Enums;

use App\Enums\LeagueTimezone;
use DateTimeImmutable;
use DateTimeZone;
use PHPUnit\Framework\TestCase;

/**
 * The names are part of the API (the README lists them, and the app keeps
 * the same list): changing one changes the hour of saved leagues' matches.
 */
class LeagueTimezoneTest extends TestCase
{
    public function test_time_zones(): void
    {
        $this->assertSame(
            [
                'Central' => 'America/Mexico_City',
                'Southeast' => 'America/Cancun',
                'Pacific' => 'America/Mazatlan',
                'Northwest' => 'America/Tijuana',
                'BorderCentral' => 'America/Matamoros',
                'BorderMountain' => 'America/Ciudad_Juarez',
            ],
            array_column(LeagueTimezone::cases(), 'value', 'name')
        );
    }

    public function test_a_league_that_does_not_say_is_in_the_centre(): void
    {
        $this->assertSame(LeagueTimezone::Central, LeagueTimezone::DEFAULT);
    }

    /**
     * What the README says of each one: its hours from UTC in winter and
     * in summer. It also tells that this server knows them all by name.
     */
    public function test_each_one_is_as_far_from_utc_as_the_readme_says(): void
    {
        $offsets = fn (LeagueTimezone $timezone): array => array_map(
            fn (string $day): string => (new DateTimeImmutable($day.' 12:00', new DateTimeZone($timezone->value)))->format('P'),
            ['2027-01-16', '2027-07-17'],
        );

        $this->assertSame([
            'Central' => ['-06:00', '-06:00'],
            'Southeast' => ['-05:00', '-05:00'],
            'Pacific' => ['-07:00', '-07:00'],
            'Northwest' => ['-08:00', '-07:00'],
            'BorderCentral' => ['-06:00', '-05:00'],
            'BorderMountain' => ['-07:00', '-06:00'],
        ], array_combine(array_column(LeagueTimezone::cases(), 'name'), array_map($offsets, LeagueTimezone::cases())));
    }
}
