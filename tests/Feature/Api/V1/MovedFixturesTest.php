<?php

namespace Tests\Feature\Api\V1;

use App\Enums\LeagueTimezone;
use App\Enums\Sport;
use App\Enums\TournamentFormat;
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

class MovedFixturesTest extends TestCase
{
    use RefreshDatabase;

    private const NOW = '2027-01-10T15:00:00.000000Z';

    private const MINE = '/api/v1/user/moved-fixtures';

    private Tournament $tournament;

    private User $responsible;

    /** Ana captains Team Rex, and Beto plays on it. */
    private User $ana;

    private User $beto;

    private Team $rex;

    private Team $halcones;

    /** Team Rex vs. Halcones on Saturday the 16th at 18:30, on Cancha 2. */
    private Fixture $fixture;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo(self::NOW);

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['tournament_name' => 'Apertura 2027', 'start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);
        [$this->ana, $this->beto] = User::factory()->count(2)->create()->all();
        $this->rex = Team::factory()->for($this->ana, 'captain')->create(['team_name' => 'Team Rex']);
        $this->halcones = Team::factory()->create(['team_name' => 'Halcones']);
        $this->rex->members()->create(['user_id' => $this->beto->id]);
        $this->fixture = $this->match($this->rex, $this->halcones, ['match_time' => '18:30', 'field_name' => 'Cancha 2']);

        Sanctum::actingAs($this->responsible);
    }

    /**
     * @param  array<string, mixed>  $fields
     */
    private function match(Team $home, Team $away, array $fields = [], ?Tournament $tournament = null): Fixture
    {
        return ($tournament ?? $this->tournament)->fixtures()->create([
            'round' => 1,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => '2027-01-16',
            ...$fields,
        ]);
    }

    /**
     * Sets when and where a match is played, as its league's responsible user.
     */
    private function setMatch(?string $date, ?string $time, ?string $field, ?Fixture $fixture = null): TestResponse
    {
        Sanctum::actingAs($this->responsible);
        $fixture ??= $this->fixture;

        return $this->putJson("/api/v1/tournaments/{$fixture->tournament_id}/fixtures/{$fixture->id}", [
            'match_date' => $date,
            'match_time' => $time,
            'field_name' => $field,
        ])->assertOk();
    }

    /**
     * A match that moved, without going through the API.
     *
     * @param  array<string, mixed>  $fields
     */
    private function moved(Team $home, Team $away, array $fields = [], ?Tournament $tournament = null): Fixture
    {
        $fixture = $this->match($home, $away, ['match_date' => '2027-01-17', ...$fields], $tournament);
        $fixture->forceFill(['moved_at' => now(), 'moved_from_date' => '2027-01-16'])->save();

        return $fixture;
    }

    /**
     * @return list<int>
     */
    private function mine(User $user): array
    {
        Sanctum::actingAs($user);

        return $this->getJson(self::MINE)->assertOk()->assertJson(['success' => true])->json('data.*.id');
    }

    // What counts as a move

    public function test_a_match_starts_where_it_always_was(): void
    {
        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/fixtures")
            ->assertOk()
            ->assertJsonPath('data.0.moved_at', null)
            ->assertJsonPath('data.0.moved_from', null);
    }

    /**
     * @return array<string, array{0: string, 1: string|null, 2: string|null}>
     */
    public static function moves(): array
    {
        return [
            'another day' => ['2027-01-17', '18:30', 'Cancha 2'],
            'another time' => ['2027-01-16', '20:00', 'Cancha 2'],
            'another field' => ['2027-01-16', '18:30', 'Cancha 1'],
            'all three' => ['2027-01-17', '20:00', 'Cancha 1'],
            'a time that is no longer known' => ['2027-01-16', null, 'Cancha 2'],
            'a field that is no longer known' => ['2027-01-16', '18:30', null],
        ];
    }

    #[DataProvider('moves')]
    public function test_changing_what_a_match_already_had_moves_it(string $date, ?string $time, ?string $field): void
    {
        $this->setMatch($date, $time, $field)
            ->assertJsonPath('data.id', $this->fixture->id)
            ->assertJsonPath('data.match_date', $date)
            ->assertJsonPath('data.match_time', $time)
            ->assertJsonPath('data.field_name', $field)
            ->assertJsonPath('data.moved_at', self::NOW)
            ->assertJsonPath('data.moved_from', ['match_date' => '2027-01-16', 'match_time' => '18:30', 'field_name' => 'Cancha 2']);
    }

    public function test_the_answer_is_the_match_as_the_schedule_lists_it(): void
    {
        $answered = $this->setMatch('2027-01-17', '18:30', 'Cancha 2')->json('data');

        $listed = $this->getJson("/api/v1/tournaments/{$this->tournament->id}/fixtures")->json('data.0');

        $this->assertSame($listed, $answered);
        $this->assertSame(['id' => $this->rex->id, 'team_name' => 'Team Rex'], $answered['home_team']);
    }

    public function test_giving_a_match_its_time_and_field_for_the_first_time_moves_nothing(): void
    {
        $bare = $this->match($this->halcones, $this->rex, ['round' => 2]);

        $this->setMatch('2027-01-16', '18:30', 'Cancha 2', $bare)
            ->assertJsonPath('data.match_time', '18:30')
            ->assertJsonPath('data.moved_at', null)
            ->assertJsonPath('data.moved_from', null);
    }

    public function test_a_match_without_a_time_that_changes_day_is_moved(): void
    {
        $bare = $this->match($this->halcones, $this->rex, ['round' => 2]);

        $this->setMatch('2027-01-23', '18:30', null, $bare)
            ->assertJsonPath('data.moved_at', self::NOW)
            ->assertJsonPath('data.moved_from', ['match_date' => '2027-01-16', 'match_time' => null, 'field_name' => null]);
    }

    public function test_saving_a_match_as_it_is_moves_nothing(): void
    {
        $this->setMatch('2027-01-16', '18:30', 'Cancha 2')->assertJsonPath('data.moved_at', null);
    }

    public function test_saving_a_moved_match_as_it_is_keeps_its_notice(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->travel(3)->hours();

        $this->setMatch('2027-01-17', '18:30', 'Cancha 2')
            ->assertJsonPath('data.moved_at', self::NOW)
            ->assertJsonPath('data.moved_from.match_date', '2027-01-16');
    }

    public function test_a_match_moved_again_says_where_it_was_just_before(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->travel(2)->days();

        $this->setMatch('2027-01-18', '19:00', 'Cancha 2')
            ->assertJsonPath('data.moved_at', '2027-01-12T15:00:00.000000Z')
            ->assertJsonPath('data.moved_from', ['match_date' => '2027-01-17', 'match_time' => '18:30', 'field_name' => 'Cancha 2']);
    }

    public function test_putting_a_match_back_where_it_was_takes_the_notice_away(): void
    {
        $this->setMatch('2027-01-17', '20:00', 'Cancha 1');

        $this->setMatch('2027-01-16', '18:30', 'Cancha 2')
            ->assertJsonPath('data.moved_at', null)
            ->assertJsonPath('data.moved_from', null);

        $this->assertSame([], $this->mine($this->ana));
    }

    public function test_completing_a_moved_match_keeps_its_notice_as_it_was(): void
    {
        $bare = $this->match($this->halcones, $this->rex, ['round' => 2]);
        $this->setMatch('2027-01-23', null, null, $bare);
        $this->travel(1)->days();

        $this->setMatch('2027-01-23', '18:30', 'Cancha 2', $bare)
            ->assertJsonPath('data.moved_at', self::NOW)
            ->assertJsonPath('data.moved_from', ['match_date' => '2027-01-16', 'match_time' => null, 'field_name' => null]);
    }

    public function test_correcting_the_day_of_a_match_that_was_played_moves_nothing(): void
    {
        $this->fixture->update(['home_score' => 2, 'away_score' => 1]);

        $this->setMatch('2027-01-15', '18:30', 'Cancha 2')
            ->assertJsonPath('data.match_date', '2027-01-15')
            ->assertJsonPath('data.moved_at', null);
    }

    public function test_where_a_match_was_is_never_up_to_the_request(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->putJson("/api/v1/tournaments/{$this->tournament->id}/fixtures/{$this->fixture->id}", [
            'match_date' => '2027-01-16',
            'match_time' => '18:30',
            'field_name' => 'Cancha 2',
            'moved_at' => self::NOW,
            'moved_from_date' => '2027-01-01',
        ])->assertOk()->assertJsonPath('data.moved_at', null);
    }

    public function test_a_moved_match_says_so_wherever_it_is_listed(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $token = $this->putJson("/api/v1/tournaments/{$this->tournament->id}/public-link")->json('data.public_token');
        $from = ['match_date' => '2027-01-16', 'match_time' => '18:30', 'field_name' => 'Cancha 2'];

        foreach ([
            "/api/v1/tournaments/{$this->tournament->id}/fixtures" => 'data.0',
            "/api/v1/teams/{$this->rex->id}/fixtures" => 'data.0',
            "/api/v1/public/tournaments/{$token}" => 'data.fixtures.0',
        ] as $url => $path) {
            $this->getJson($url)
                ->assertOk()
                ->assertJsonPath("{$path}.moved_at", self::NOW)
                ->assertJsonPath("{$path}.moved_from", $from);
        }
    }

    // The moved matches of someone's teams

    public function test_moved_matches_require_authentication(): void
    {
        $this->app['auth']->forgetGuards();

        $this->getJson(self::MINE)->assertUnauthorized();
    }

    public function test_a_captain_is_told_of_a_moved_match_with_its_tournament(): void
    {
        $this->setMatch('2027-01-17', '20:00', 'Cancha 1');
        Sanctum::actingAs($this->ana);

        $this->getJson(self::MINE)->assertOk()->assertExactJson(['success' => true, 'data' => [[
            'id' => $this->fixture->id,
            'tournament_id' => $this->tournament->id,
            'round' => 1,
            'group_number' => null,
            'stage' => 1,
            'bracket_position' => null,
            'leg' => 0,
            'match_date' => '2027-01-17',
            'match_time' => '20:00',
            'field_name' => 'Cancha 1',
            'moved_at' => self::NOW,
            'moved_from' => ['match_date' => '2027-01-16', 'match_time' => '18:30', 'field_name' => 'Cancha 2'],
            'postponed_at' => null,
            'home_score' => null,
            'away_score' => null,
            'home_penalties' => null,
            'away_penalties' => null,
            'no_show_team_id' => null,
            'home_team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
            'away_team' => ['id' => $this->halcones->id, 'team_name' => 'Halcones'],
            'tournament' => [
                'id' => $this->tournament->id,
                'league_id' => $this->tournament->league_id,
                'tournament_name' => 'Apertura 2027',
                'sport' => Sport::Soccer->value,
                'timezone' => 'America/Mexico_City',
            ],
        ]]]);
    }

    public function test_its_players_and_the_other_teams_captain_are_told_too(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');

        $this->assertSame([$this->fixture->id], $this->mine($this->beto));
        $this->assertSame([$this->fixture->id], $this->mine($this->halcones->captain));
    }

    public function test_nobody_else_is_told(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');

        $this->assertSame([], $this->mine(User::factory()->create()));
        // Not even who moved it, unless they play in it.
        $this->assertSame([], $this->mine($this->responsible));
    }

    public function test_only_matches_that_moved_are_listed(): void
    {
        $this->match($this->halcones, $this->rex, ['round' => 2, 'match_date' => '2027-01-23']);

        $this->assertSame([], $this->mine($this->ana));
    }

    public function test_the_latest_move_comes_first(): void
    {
        $second = $this->match($this->halcones, $this->rex, ['round' => 2, 'match_date' => '2027-01-23']);
        $this->setMatch('2027-01-24', null, null, $second);
        $this->travel(1)->hours();
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');

        $this->assertSame([$this->fixture->id, $second->id], $this->mine($this->ana));
    }

    public function test_a_match_that_was_played_is_no_longer_news(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->fixture->update(['home_score' => 2, 'away_score' => 1]);

        $this->assertSame([], $this->mine($this->ana));
    }

    public function test_a_match_whose_day_passed_is_no_longer_news(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');

        // Its league is in the centre, six hours behind UTC: the 17th ends there at 06:00 UTC on the 18th.
        $this->travelTo('2027-01-18T05:59:00Z');
        $this->assertSame([$this->fixture->id], $this->mine($this->ana));

        $this->travelTo('2027-01-18T06:00:00Z');
        $this->assertSame([], $this->mine($this->ana));
    }

    /**
     * Which day it is depends on where the field is: the one on the clock
     * of the match's league.
     */
    #[DataProvider('lastMinutes')]
    public function test_the_day_passes_when_it_does_at_the_field(LeagueTimezone $timezone, string $lastMinute): void
    {
        $this->tournament->league->update(['timezone' => $timezone]);
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');

        $this->travelTo($lastMinute);
        $this->assertSame([$this->fixture->id], $this->mine($this->ana));

        $this->travel(1)->minutes();
        $this->assertSame([], $this->mine($this->ana));
    }

    /**
     * @return array<string, array{LeagueTimezone, string}>
     */
    public static function lastMinutes(): array
    {
        return [
            'Cancún, five hours behind UTC' => [LeagueTimezone::Southeast, '2027-01-18T04:59:00Z'],
            'the centre, six' => [LeagueTimezone::Central, '2027-01-18T05:59:00Z'],
            'Matamoros, six in winter' => [LeagueTimezone::BorderCentral, '2027-01-18T05:59:00Z'],
            'Mazatlán, seven' => [LeagueTimezone::Pacific, '2027-01-18T06:59:00Z'],
            'Ciudad Juárez, seven in winter' => [LeagueTimezone::BorderMountain, '2027-01-18T06:59:00Z'],
            'Tijuana, eight in winter' => [LeagueTimezone::Northwest, '2027-01-18T07:59:00Z'],
        ];
    }

    public function test_summer_time_on_the_border_ends_the_day_an_hour_sooner(): void
    {
        $this->tournament->league->update(['timezone' => LeagueTimezone::Northwest]);
        $this->moved($this->halcones, $this->rex, ['round' => 2, 'match_date' => '2027-07-17']);

        $this->travelTo('2027-07-18T06:59:00Z');
        $this->assertCount(1, $this->mine($this->ana));

        $this->travelTo('2027-07-18T07:00:00Z');
        $this->assertSame([], $this->mine($this->ana));
    }

    public function test_each_match_goes_by_the_day_at_its_own_field(): void
    {
        $west = Tournament::factory()->for(League::factory()->state(['timezone' => LeagueTimezone::Northwest]))->create();
        $east = Tournament::factory()->for(League::factory()->state(['timezone' => LeagueTimezone::Southeast]))->create();
        $inTijuana = $this->moved($this->rex, $this->halcones, [], $west);
        $inCancun = $this->moved($this->rex, $this->halcones, [], $east);
        $inTheCentre = $this->moved($this->halcones, $this->rex, ['round' => 2]);
        $ids = fn (): array => collect($this->mine($this->ana))->sort()->values()->all();

        // The 17th everywhere.
        $this->travelTo('2027-01-18T04:00:00Z');
        $this->assertSame([$inTijuana->id, $inCancun->id, $inTheCentre->id], $ids());

        // Already the 18th in Cancún, and nowhere else.
        $this->travelTo('2027-01-18T05:30:00Z');
        $this->assertSame([$inTijuana->id, $inTheCentre->id], $ids());

        // And in the centre.
        $this->travelTo('2027-01-18T06:30:00Z');
        $this->assertSame([$inTijuana->id], $ids());

        $this->travelTo('2027-01-18T08:00:00Z');
        $this->assertSame([], $ids());
    }

    public function test_each_says_the_time_zone_of_its_league(): void
    {
        $west = Tournament::factory()->for(League::factory()->state(['timezone' => LeagueTimezone::Northwest]))->create();
        $this->moved($this->rex, $this->halcones, [], $west);
        $this->travel(1)->minutes();
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        Sanctum::actingAs($this->ana);

        $this->getJson(self::MINE)->assertOk()->assertJsonPath('data.*.tournament.timezone', ['America/Mexico_City', 'America/Tijuana']);
    }

    public function test_someone_dropped_from_the_team_is_no_longer_told(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->rex->members()->where('user_id', $this->beto->id)->delete();

        $this->assertSame([], $this->mine($this->beto));
    }

    public function test_the_matches_of_a_deleted_team_are_not_its_captains_news(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->rex->delete();

        $this->assertSame([], $this->mine($this->ana));
        // Nor of someone who played on it. The rival still plays the match.
        $this->assertSame([], $this->mine($this->beto));
        $this->assertSame([$this->fixture->id], $this->mine($this->halcones->captain));
    }

    public function test_matches_of_deleted_tournaments_and_leagues_are_left_out(): void
    {
        $gone = Tournament::factory()->create();
        $orphan = Tournament::factory()->create();
        $this->moved($this->rex, $this->halcones, [], $gone);
        $this->moved($this->rex, $this->halcones, [], $orphan);
        $kept = $this->moved($this->halcones, $this->rex, ['round' => 2]);

        $gone->delete();
        $orphan->league->delete();

        $this->assertSame([$kept->id], $this->mine($this->ana));
    }

    public function test_someone_on_both_teams_is_told_once(): void
    {
        $this->halcones->members()->create(['user_id' => $this->ana->id]);
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');

        $this->assertSame([$this->fixture->id], $this->mine($this->ana));
    }

    public function test_at_most_fifty_are_listed(): void
    {
        foreach (range(2, 56) as $round) {
            $rival = Team::factory()->create();
            $this->moved($this->rex, $rival, ['round' => $round]);
        }

        $this->assertCount(50, $this->mine($this->ana));
    }
}
