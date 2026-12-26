<?php

namespace Tests\Unit\Enums;

use App\Enums\LeagueTimezone;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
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

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        parent::tearDown();
    }

    /**
     * @param  array<string, string>  $days
     */
    #[DataProvider('moments')]
    public function test_today_is_the_day_on_its_own_clock(string $moment, array $days): void
    {
        Carbon::setTestNow($moment);

        $this->assertSame($days, array_combine(
            array_column(LeagueTimezone::cases(), 'name'),
            array_map(fn (LeagueTimezone $timezone): string => $timezone->today(), LeagueTimezone::cases()),
        ));
    }

    /**
     * @return array<string, array{string, array<string, string>}>
     */
    public static function moments(): array
    {
        $all = fn (string $day): array => array_fill_keys(array_column(LeagueTimezone::cases(), 'name'), $day);

        return [
            'midday everywhere' => ['2027-01-17T18:00:00Z', $all('2027-01-17')],
            'the evening, when UTC is already in tomorrow' => ['2027-01-18T03:00:00Z', $all('2027-01-17')],
            'midnight in Cancún alone' => ['2027-01-17T05:00:00Z', [...$all('2027-01-16'), 'Southeast' => '2027-01-17']],
            'midnight in the centre' => ['2027-01-17T06:00:00Z', [...$all('2027-01-16'), 'Southeast' => '2027-01-17', 'Central' => '2027-01-17', 'BorderCentral' => '2027-01-17']],
            'a minute before midnight in Tijuana' => ['2027-01-17T07:59:00Z', [...$all('2027-01-17'), 'Northwest' => '2027-01-16']],
            'summer, when the border is an hour ahead' => ['2027-07-17T05:30:00Z', [...$all('2027-07-16'), 'Southeast' => '2027-07-17', 'BorderCentral' => '2027-07-17']],
        ];
    }

    public function test_days_groups_them_by_the_day_it_is(): void
    {
        Carbon::setTestNow('2027-01-17T18:00:00Z');
        $this->assertSame(['2027-01-17' => array_column(LeagueTimezone::cases(), 'value')], LeagueTimezone::days());

        Carbon::setTestNow('2027-01-17T06:30:00Z');
        $this->assertSame([
            '2027-01-17' => ['America/Mexico_City', 'America/Cancun', 'America/Matamoros'],
            '2027-01-16' => ['America/Mazatlan', 'America/Tijuana', 'America/Ciudad_Juarez'],
        ], LeagueTimezone::days());
    }
}
