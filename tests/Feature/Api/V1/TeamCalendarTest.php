<?php

namespace Tests\Feature\Api\V1;

use App\Enums\LeagueTimezone;
use App\Enums\Sport;
use App\Enums\Stage;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TeamCalendarTest extends TestCase
{
    use RefreshDatabase;

    private const TOKEN = '/^[a-z0-9]{32}$/';

    private User $ana;

    private User $beto;

    private Team $rex;

    private Team $halcones;

    private Tournament $tournament;

    protected function setUp(): void
    {
        parent::setUp();

        config(['app.url' => 'https://montana.example']);

        $this->ana = User::factory()->create(['name' => 'Ana']);
        $this->beto = User::factory()->create(['name' => 'Beto']);
        $this->rex = Team::factory()->for($this->ana, 'captain')->create(['team_name' => 'Team Rex']);
        $this->rex->members()->create(['user_id' => $this->beto->id]);
        $this->halcones = Team::factory()->create(['team_name' => 'Halcones']);
        $this->tournament = Tournament::factory()->create(['tournament_name' => 'Apertura 2027']);
    }

    private function linkUrl(?Team $team = null): string
    {
        return '/api/v1/teams/'.($team ?? $this->rex)->id.'/calendar';
    }

    private function calendarUrl(string $token): string
    {
        return "/api/v1/public/teams/{$token}/calendar.ics";
    }

    /** Turns the calendar on as the team's captain, and returns its token. */
    private function turnOn(): string
    {
        Sanctum::actingAs($this->ana);

        return $this->putJson($this->linkUrl())->assertOk()->json('data.calendar_token');
    }

    /** A calendar is nobody to the API. */
    private function signOut(): void
    {
        $this->app['auth']->forgetGuards();
    }

    /**
     * A match of Team Rex's tournament, at home for the first team.
     *
     * @param  array<string, mixed>  $fields
     */
    private function fixture(Team $home, Team $away, string $date, array $fields = []): Fixture
    {
        return Fixture::create([
            'tournament_id' => $this->tournament->id,
            'round' => 1,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => $date,
            ...$fields,
        ]);
    }

    /** The team's calendar as whoever has its address gets it. */
    private function calendar(?string $token = null): TestResponse
    {
        $token ??= $this->turnOn();
        $this->signOut();

        return $this->get($this->calendarUrl($token));
    }

    /**
     * A calendar's lines, each one whole again.
     *
     * @return list<string>
     */
    private function lines(TestResponse $response): array
    {
        return explode("\r\n", rtrim(str_replace("\r\n ", '', (string) $response->getContent()), "\r\n"));
    }

    /**
     * A calendar's events, each as what it says by name ("SUMMARY" =>
     * "Team Rex vs. Halcones"), with the name's parameters if it has them.
     *
     * @return list<array<string, string>>
     */
    private function events(TestResponse $response): array
    {
        $events = [];
        $event = null;

        foreach ($this->lines($response) as $line) {
            if ('BEGIN:VEVENT' === $line) {
                $event = [];
            } elseif ('END:VEVENT' === $line) {
                $events[] = $event;
                $event = null;
            } elseif (null !== $event) {
                [$name, $value] = explode(':', $line, 2);
                $event[$name] = $value;
            }
        }

        return $events;
    }

    // Turning it on

    public function test_a_team_has_no_calendar_until_its_captain_turns_it_on(): void
    {
        Sanctum::actingAs($this->ana);

        $this->getJson('/api/v1/teams/'.$this->rex->id)->assertOk()->assertJsonPath('data.calendar_token', null);
        $this->assertNull($this->rex->refresh()->calendar_token);
    }

    public function test_the_captain_turns_the_calendar_on(): void
    {
        Sanctum::actingAs($this->ana);

        $response = $this->putJson($this->linkUrl())
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Calendario activado correctamente.']);

        $token = $this->rex->refresh()->calendar_token;

        $this->assertMatchesRegularExpression(self::TOKEN, $token);
        $response->assertJsonPath('data', [...$this->rex->toArray(), 'calendar_token' => $token]);
    }

    public function test_turning_it_on_again_keeps_the_same_address(): void
    {
        $token = $this->turnOn();

        $this->assertSame($token, $this->turnOn());
    }

    public function test_each_team_gets_its_own_address(): void
    {
        $other = Team::factory()->for($this->ana, 'captain')->create();

        $this->assertNotSame($this->turnOn(), $this->putJson($this->linkUrl($other))->json('data.calendar_token'));
    }

    /**
     * @return array<string, array{string}>
     */
    public static function changes(): array
    {
        return ['turning it on' => ['putJson'], 'turning it off' => ['deleteJson']];
    }

    #[DataProvider('changes')]
    public function test_only_the_captain_turns_the_calendar_on_and_off(string $request): void
    {
        $token = $this->turnOn();

        // A player of the team, and someone who has nothing to do with it.
        foreach ([$this->beto, User::factory()->create()] as $other) {
            Sanctum::actingAs($other);

            $this->{$request}($this->linkUrl())->assertForbidden()->assertExactJson([
                'success' => false,
                'message' => 'Solo el capitán puede activar o desactivar el calendario del equipo.',
            ]);
        }

        $this->assertSame($token, $this->rex->refresh()->calendar_token);
    }

    #[DataProvider('changes')]
    public function test_a_team_that_does_not_exist_has_no_calendar_to_change(string $request): void
    {
        Sanctum::actingAs($this->ana);
        $deleted = Team::factory()->for($this->ana, 'captain')->create();
        $deleted->delete();

        foreach ([$this->linkUrl($deleted), '/api/v1/teams/999999/calendar'] as $url) {
            $this->{$request}($url)->assertNotFound()->assertExactJson(['success' => false, 'message' => 'No se encontró el equipo.']);
        }
    }

    #[DataProvider('changes')]
    public function test_changing_the_calendar_requires_signing_in(string $request): void
    {
        $this->{$request}($this->linkUrl())->assertUnauthorized();
    }

    // Turning it off

    public function test_the_captain_turns_the_calendar_off_and_its_address_stops_working(): void
    {
        $token = $this->turnOn();

        $this->deleteJson($this->linkUrl())
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Calendario desactivado correctamente.'])
            ->assertJsonPath('data.calendar_token', null);

        $this->assertNull($this->rex->refresh()->calendar_token);
        $this->calendar($token)->assertNotFound();
    }

    public function test_turning_off_a_calendar_that_is_off_changes_nothing(): void
    {
        Sanctum::actingAs($this->ana);

        $this->deleteJson($this->linkUrl())->assertOk()->assertJsonPath('data.calendar_token', null);
    }

    public function test_a_calendar_turned_on_again_has_a_new_address(): void
    {
        $old = $this->turnOn();
        $this->deleteJson($this->linkUrl())->assertOk();
        $new = $this->turnOn();

        $this->assertNotSame($old, $new);
        $this->calendar($old)->assertNotFound();
        $this->calendar($new)->assertOk();
    }

    public function test_a_team_handed_over_keeps_its_calendar_and_the_new_captain_decides(): void
    {
        $token = $this->turnOn();
        $this->putJson('/api/v1/teams/'.$this->rex->id.'/captain', ['user_id' => $this->beto->id])->assertOk();

        // It is no longer Ana's to turn off.
        $this->deleteJson($this->linkUrl())->assertForbidden();
        $this->calendar($token)->assertOk();

        Sanctum::actingAs($this->beto);
        $this->deleteJson($this->linkUrl())->assertOk();
        $this->calendar($token)->assertNotFound();
    }

    // Who is told its address

    public function test_the_captain_and_the_players_are_told_the_address(): void
    {
        $token = $this->turnOn();

        foreach ([$this->ana, $this->beto] as $own) {
            Sanctum::actingAs($own);

            $this->getJson('/api/v1/teams/'.$this->rex->id)->assertOk()->assertJsonPath('data.calendar_token', $token);
        }
    }

    public function test_nobody_else_is_told_the_address(): void
    {
        $this->turnOn();

        $invited = User::factory()->create();
        $this->rex->invitations()->create(['user_id' => $invited->id]);
        $dropped = User::factory()->create();
        $this->rex->members()->create(['user_id' => $dropped->id])->delete();

        foreach ([User::factory()->create(), $invited, $dropped] as $other) {
            Sanctum::actingAs($other);

            $this->getJson('/api/v1/teams/'.$this->rex->id)->assertOk()->assertJsonMissingPath('data.calendar_token');
        }
    }

    public function test_lists_of_teams_leave_the_address_out(): void
    {
        $this->turnOn();
        $this->tournament->teamEntries()->create(['team_id' => $this->rex->id]);

        $this->getJson('/api/v1/teams')->assertOk()->assertJsonCount(1, 'data')->assertJsonMissingPath('data.0.calendar_token');
        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/teams")->assertOk()->assertDontSee('calendar_token');
        $this->postJson('/api/v1/teams/lookup', ['email' => $this->ana->email])->assertOk()->assertDontSee('calendar_token');

        Sanctum::actingAs($this->beto);
        $this->getJson('/api/v1/user/teams')->assertOk()->assertJsonCount(1, 'data')->assertJsonMissingPath('data.0.calendar_token');
    }

    // The calendar

    public function test_whoever_has_the_address_gets_the_calendar_without_signing_in(): void
    {
        $response = $this->calendar()->assertOk();

        $response->assertHeader('Content-Type', 'text/calendar; charset=utf-8');
        $response->assertHeader('X-Robots-Tag', 'noindex');
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('no-cache', (string) $response->headers->get('Cache-Control'));
        $this->assertStringContainsString('private', (string) $response->headers->get('Cache-Control'));
        $this->assertStringNotContainsString('public', (string) $response->headers->get('Cache-Control'));
    }

    public function test_a_calendar_without_matches_is_still_a_calendar_by_the_teams_name(): void
    {
        $this->assertSame([
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Montana//Calendario de equipo//ES',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'NAME:Team Rex',
            'X-WR-CALNAME:Team Rex',
            'X-WR-CALDESC:Partidos de Team Rex en Montana.',
            'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
            'X-PUBLISHED-TTL:PT1H',
            'END:VCALENDAR',
        ], $this->lines($this->calendar()));
    }

    /**
     * @return array<string, array{string}>
     */
    public static function tokensNobodyHas(): array
    {
        return [
            'one no team has' => [str_repeat('a', 32)],
            'too short' => ['abc'],
            'too long' => [str_repeat('a', 33)],
            'with capitals' => [str_repeat('A', 32)],
        ];
    }

    #[DataProvider('tokensNobodyHas')]
    public function test_an_address_nobody_has_is_not_found(string $token): void
    {
        $this->turnOn();
        $this->signOut();

        $this->getJson($this->calendarUrl($token))->assertNotFound();
    }

    public function test_a_calendar_that_does_not_exist_says_so_in_spanish(): void
    {
        $this->getJson($this->calendarUrl(str_repeat('a', 32)))
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Calendario no encontrado.']);
    }

    public function test_a_deleted_teams_calendar_is_gone(): void
    {
        $token = $this->turnOn();
        $this->deleteJson('/api/v1/teams/'.$this->rex->id)->assertOk();

        $this->calendar($token)->assertNotFound();
    }

    public function test_a_match_with_a_time_starts_then_at_its_field_and_lasts_what_its_sport_does(): void
    {
        $this->travelTo('2026-12-23 18:00:00');
        // 18:30 in Mexico City, six hours behind: half past midnight, the next day.
        $fixture = $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30', 'field_name' => 'Cancha 2']);

        $this->assertSame([[
            'UID' => "partido-{$fixture->id}@montana.example",
            'DTSTAMP' => '20261223T180000Z',
            'LAST-MODIFIED' => '20261223T180000Z',
            'DTSTART' => '20270117T003000Z',
            'DTEND' => '20270117T023000Z',
            'SUMMARY' => 'Team Rex vs. Halcones',
            'LOCATION' => 'Cancha 2',
            'DESCRIPTION' => 'Jornada 1 · Apertura 2027',
            'TRANSP' => 'OPAQUE',
        ]], $this->events($this->calendar()));
    }

    public function test_an_american_football_match_lasts_three_hours(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '10:00']);

        $event = $this->events($this->calendar())[0];

        $this->assertSame(['20270116T160000Z', '20270116T190000Z'], [$event['DTSTART'], $event['DTEND']]);
    }

    public function test_a_match_without_a_time_takes_the_whole_day_and_nobodys_time(): void
    {
        $this->fixture($this->rex, $this->halcones, '2027-01-31');

        $event = $this->events($this->calendar())[0];

        // Up to the next day, which is in another month.
        $this->assertSame('20270131', $event['DTSTART;VALUE=DATE']);
        $this->assertSame('20270201', $event['DTEND;VALUE=DATE']);
        $this->assertSame('TRANSPARENT', $event['TRANSP']);
        $this->assertArrayNotHasKey('LOCATION', $event);
        $this->assertArrayNotHasKey('DTSTART', $event);
    }

    public function test_times_are_told_in_the_time_zone_of_the_league(): void
    {
        $this->tournament->league->update(['timezone' => LeagueTimezone::Northwest]);
        // Tijuana is eight hours behind in winter and seven in summer.
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30']);
        $this->fixture($this->halcones, $this->rex, '2027-07-17', ['round' => 2, 'match_time' => '18:30']);

        $this->assertSame(['20270117T023000Z', '20270718T013000Z'], array_column($this->events($this->calendar()), 'DTSTART'));
    }

    /**
     * 18:30 on a winter and on a summer day, as the instant it is.
     *
     * @return array<string, array{LeagueTimezone, string, string}>
     */
    public static function timezones(): array
    {
        return [
            'the centre, six hours behind all year' => [LeagueTimezone::Central, '20270117T003000Z', '20270718T003000Z'],
            'the southeast, five all year' => [LeagueTimezone::Southeast, '20270116T233000Z', '20270717T233000Z'],
            'the Pacific, seven all year' => [LeagueTimezone::Pacific, '20270117T013000Z', '20270718T013000Z'],
            'the northwest, eight and seven in summer' => [LeagueTimezone::Northwest, '20270117T023000Z', '20270718T013000Z'],
            'the border with the centre\'s hour, six and five in summer' => [LeagueTimezone::BorderCentral, '20270117T003000Z', '20270717T233000Z'],
            'the border an hour behind, seven and six in summer' => [LeagueTimezone::BorderMountain, '20270117T013000Z', '20270718T003000Z'],
        ];
    }

    #[DataProvider('timezones')]
    public function test_each_time_zone_tells_its_hour(LeagueTimezone $timezone, string $winter, string $summer): void
    {
        $this->tournament->league->update(['timezone' => $timezone]);
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30']);
        $this->fixture($this->halcones, $this->rex, '2027-07-17', ['round' => 2, 'match_time' => '18:30']);

        $this->assertSame([$winter, $summer], array_column($this->events($this->calendar()), 'DTSTART'));
    }

    public function test_a_team_that_plays_in_two_leagues_gets_each_match_in_its_leagues_time_zone(): void
    {
        $inCancun = Tournament::factory()
            ->for(League::factory()->state(['timezone' => LeagueTimezone::Southeast]))
            ->create(['tournament_name' => 'Copa Caribe']);
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30']);
        $this->fixture($this->rex, $this->halcones, '2027-01-23', ['tournament_id' => $inCancun->id, 'match_time' => '18:30']);

        $this->assertSame(['20270117T003000Z', '20270123T233000Z'], array_column($this->events($this->calendar()), 'DTSTART'));
    }

    public function test_the_calendar_says_no_time_zone_of_its_own(): void
    {
        // Every time is an instant: a zone for the whole calendar would be
        // wrong for a team that plays in two, and some calendars misread it.
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30']);

        $content = (string) $this->calendar()->getContent();

        $this->assertStringNotContainsString('X-WR-TIMEZONE', $content);
        $this->assertStringNotContainsString('TZID', $content);
    }

    public function test_a_match_with_a_result_says_it(): void
    {
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['home_score' => 2, 'away_score' => 1]);
        $this->fixture($this->halcones, $this->rex, '2027-01-23', [
            'round' => 3,
            'stage' => Stage::Semifinals,
            'leg' => 2,
            'home_score' => 1,
            'away_score' => 1,
            'home_penalties' => 4,
            'away_penalties' => 3,
        ]);

        $this->assertSame([
            ['Team Rex 2 – 1 Halcones', 'Jornada 1 · Apertura 2027'],
            ['Halcones 1 (4) – (3) 1 Team Rex', 'Semifinales\, vuelta · Apertura 2027'],
        ], array_map(fn (array $event): array => [$event['SUMMARY'], $event['DESCRIPTION']], $this->events($this->calendar())));
    }

    public function test_a_match_a_team_missed_says_who(): void
    {
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['home_score' => 3, 'away_score' => 0, 'no_show_team_id' => $this->halcones->id]);

        $event = $this->events($this->calendar())[0];

        $this->assertSame('Team Rex 3 – 0 Halcones', $event['SUMMARY']);
        $this->assertSame('Jornada 1 · Apertura 2027\nHalcones no se presentó.', $event['DESCRIPTION']);
    }

    public function test_a_postponed_match_stays_on_its_day_saying_so(): void
    {
        $fixture = $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30']);
        $fixture->postpone();
        $fixture->save();

        $event = $this->events($this->calendar())[0];

        $this->assertSame('Pospuesto: Team Rex vs. Halcones', $event['SUMMARY']);
        $this->assertSame('Jornada 1 · Apertura 2027\nEste partido se pospuso y todavía no tiene nuevo día.', $event['DESCRIPTION']);
        $this->assertSame('20270117T003000Z', $event['DTSTART']);
        // Nobody has to keep that evening free.
        $this->assertSame('TRANSPARENT', $event['TRANSP']);
    }

    public function test_a_match_that_moves_is_the_same_event_at_its_new_time(): void
    {
        $this->travelTo('2026-12-23 18:00:00');
        $fixture = $this->fixture($this->rex, $this->halcones, '2027-01-16', ['match_time' => '18:30', 'field_name' => 'Cancha 2']);
        $token = $this->turnOn();
        $before = $this->events($this->calendar($token))[0];

        $this->travelTo('2026-12-24 09:15:00');
        $fixture->update(['match_date' => '2027-01-17', 'match_time' => '11:00', 'field_name' => 'Cancha 5']);
        $after = $this->events($this->calendar($token))[0];

        $this->assertSame($before['UID'], $after['UID']);
        $this->assertSame(['20270117T170000Z', 'Cancha 5', '20261224T091500Z'], [$after['DTSTART'], $after['LOCATION'], $after['LAST-MODIFIED']]);
    }

    public function test_it_has_the_teams_matches_of_every_tournament_in_the_order_they_are_played(): void
    {
        $third = Team::factory()->create(['team_name' => 'Toros']);
        $other = Tournament::factory()->create(['tournament_name' => 'Tazón 2027']);
        $this->fixture($this->rex, $this->halcones, '2027-02-06', ['round' => 3]);
        $this->fixture($third, $this->rex, '2027-01-23', ['tournament_id' => $other->id]);
        $this->fixture($this->halcones, $this->rex, '2027-01-16', ['round' => 2]);
        // Nobody else's.
        $this->fixture($this->halcones, $third, '2027-01-30');

        $this->assertSame([
            ['Halcones vs. Team Rex', 'Jornada 2 · Apertura 2027'],
            ['Toros vs. Team Rex', 'Jornada 1 · Tazón 2027'],
            ['Team Rex vs. Halcones', 'Jornada 3 · Apertura 2027'],
        ], array_map(fn (array $event): array => [$event['SUMMARY'], $event['DESCRIPTION']], $this->events($this->calendar())));
    }

    public function test_matches_of_a_tournament_or_a_league_that_is_gone_leave_the_calendar(): void
    {
        $gone = Tournament::factory()->create();
        $ofGoneLeague = Tournament::factory()->for(League::factory())->create();
        $this->fixture($this->rex, $this->halcones, '2027-01-16');
        $this->fixture($this->rex, $this->halcones, '2027-01-23', ['tournament_id' => $gone->id]);
        $this->fixture($this->rex, $this->halcones, '2027-01-30', ['tournament_id' => $ofGoneLeague->id]);
        $gone->delete();
        $ofGoneLeague->league->delete();

        $this->assertCount(1, $this->events($this->calendar()));
    }

    public function test_a_rival_that_was_deleted_keeps_its_name(): void
    {
        $this->fixture($this->rex, $this->halcones, '2027-01-16');
        $this->halcones->delete();

        $this->assertSame('Team Rex vs. Halcones', $this->events($this->calendar())[0]['SUMMARY']);
    }

    public function test_names_cannot_break_out_of_their_line(): void
    {
        $this->rex->update(['team_name' => "Rex, los; \\primeros\r\nBEGIN:VEVENT"]);
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['field_name' => "Cancha 2\nEND:VCALENDAR"]);

        $response = $this->calendar();
        $event = $this->events($response)[0];

        $this->assertSame('Rex\, los\; \\\\primeros\nBEGIN:VEVENT vs. Halcones', $event['SUMMARY']);
        $this->assertSame('Cancha 2\nEND:VCALENDAR', $event['LOCATION']);
        // One event, and one end of the calendar, the real ones.
        $this->assertCount(1, $this->events($response));
        $this->assertSame(1, substr_count((string) $response->getContent(), "\r\nEND:VCALENDAR"));
        $this->assertContains('NAME:Rex\, los\; \\\\primeros\nBEGIN:VEVENT', $this->lines($response));
    }

    public function test_long_lines_are_folded_without_splitting_a_letter(): void
    {
        $name = 'Atlético San Nicolás de los Garza Juvenil Ñandúes Águilas Canción Corazón';
        $this->halcones->update(['team_name' => $name]);
        $this->fixture($this->rex, $this->halcones, '2027-01-16', ['field_name' => str_repeat('ñ', 120)]);

        $response = $this->calendar();
        $content = (string) $response->getContent();

        $this->assertStringEndsWith("END:VCALENDAR\r\n", $content);
        // Only the line endings calendars expect.
        $this->assertSame(substr_count($content, "\n"), substr_count($content, "\r\n"));

        foreach (explode("\r\n", $content) as $line) {
            $this->assertLessThanOrEqual(75, strlen($line), $line);
            $this->assertTrue(mb_check_encoding($line, 'UTF-8'), $line);
        }

        $event = $this->events($response)[0];

        $this->assertSame("Team Rex vs. {$name}", $event['SUMMARY']);
        $this->assertSame(str_repeat('ñ', 120), $event['LOCATION']);
    }
}
