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
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TeamFixturesTest extends TestCase
{
    use RefreshDatabase;

    private Team $team;

    private Team $rival;

    private Tournament $tournament;

    protected function setUp(): void
    {
        parent::setUp();

        $this->team = Team::factory()->create(['team_name' => 'Team Rex']);
        $this->rival = Team::factory()->create(['team_name' => 'Halcones']);
        $this->tournament = Tournament::factory()->create(['tournament_name' => 'Apertura 2027']);

        Sanctum::actingAs(User::factory()->create());
    }

    /**
     * A match between two teams, at home for the first one.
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

    private function url(?Team $team = null): string
    {
        return '/api/v1/teams/'.($team ?? $this->team)->id.'/fixtures';
    }

    public function test_a_match_comes_with_its_teams_and_its_tournament(): void
    {
        $fixture = $this->fixture($this->team, $this->rival, '2027-01-16', ['match_time' => '18:30', 'field_name' => 'Cancha 2']);

        $this->getJson($this->url())->assertOk()->assertExactJson(['success' => true, 'data' => [[
            'id' => $fixture->id,
            'tournament_id' => $this->tournament->id,
            'round' => 1,
            'group_number' => null,
            'stage' => Stage::Regular->value,
            'bracket_position' => null,
            'leg' => 0,
            'match_date' => '2027-01-16',
            'match_time' => '18:30',
            'field_name' => 'Cancha 2',
            'moved_at' => null,
            'moved_from' => null,
            'postponed_at' => null,
            'home_score' => null,
            'away_score' => null,
            'home_penalties' => null,
            'away_penalties' => null,
            'no_show_team_id' => null,
            'home_team' => ['id' => $this->team->id, 'team_name' => 'Team Rex'],
            'away_team' => ['id' => $this->rival->id, 'team_name' => 'Halcones'],
            'tournament' => [
                'id' => $this->tournament->id,
                'league_id' => $this->tournament->league_id,
                'tournament_name' => 'Apertura 2027',
                'sport' => Sport::Soccer->value,
                'timezone' => 'America/Mexico_City',
            ],
        ]]]);
    }

    public function test_each_match_says_the_time_zone_of_its_league(): void
    {
        $other = Tournament::factory()
            ->for(League::factory()->state(['timezone' => LeagueTimezone::Northwest]))
            ->create();
        $this->fixture($this->team, $this->rival, '2027-01-16');
        $this->fixture($this->rival, $this->team, '2027-01-23', ['tournament_id' => $other->id]);
        $this->fixture($this->rival, $this->team, '2027-01-30', ['round' => 2]);

        $this->getJson($this->url())->assertOk()->assertJsonPath('data.*.tournament.timezone', [
            'America/Mexico_City',
            'America/Tijuana',
            'America/Mexico_City',
        ]);
    }

    public function test_a_league_that_changes_its_time_zone_changes_its_matches(): void
    {
        $this->fixture($this->team, $this->rival, '2027-01-16');
        $this->tournament->league->update(['timezone' => LeagueTimezone::Southeast]);

        $this->getJson($this->url())->assertOk()->assertJsonPath('data.0.tournament.timezone', 'America/Cancun');
    }

    public function test_it_lists_the_teams_matches_at_home_and_away_and_nobody_elses(): void
    {
        $third = Team::factory()->create();
        $home = $this->fixture($this->team, $this->rival, '2027-01-16');
        $away = $this->fixture($third, $this->team, '2027-01-23', ['round' => 2]);
        $this->fixture($this->rival, $third, '2027-01-30', ['round' => 3]);

        $this->getJson($this->url())->assertOk()->assertJsonPath('data.*.id', [$home->id, $away->id]);
        $this->getJson($this->url($third))->assertOk()->assertJsonCount(2, 'data');
    }

    public function test_matches_of_every_tournament_come_in_the_order_they_are_played(): void
    {
        $other = Tournament::factory()->create(['tournament_name' => 'Tazón 2027', 'sport' => Sport::AmericanFootball]);
        $late = $this->fixture($this->team, $this->rival, '2027-02-06', ['round' => 4]);
        $evening = $this->fixture($this->rival, $this->team, '2027-01-23', ['round' => 2, 'match_time' => '18:30']);
        // The same day in another tournament: earlier, and one without a time.
        $morning = $this->fixture($this->rival, $this->team, '2027-01-23', ['tournament_id' => $other->id, 'match_time' => '09:00']);
        $unknown = $this->fixture($this->team, $this->rival, '2027-01-23', ['tournament_id' => $other->id, 'round' => 2]);
        $first = $this->fixture(Team::factory()->create(), $this->team, '2027-01-16', ['round' => 3]);

        $response = $this->getJson($this->url())->assertOk();

        $response->assertJsonPath('data.*.id', [$first->id, $morning->id, $evening->id, $unknown->id, $late->id]);
        $response->assertJsonPath('data.1.tournament.tournament_name', 'Tazón 2027');
        $response->assertJsonPath('data.1.tournament.sport', Sport::AmericanFootball->value);
    }

    public function test_results_and_playoff_matches_are_there_too(): void
    {
        $this->fixture($this->team, $this->rival, '2027-01-16', ['home_score' => 2, 'away_score' => 1]);
        $this->fixture($this->rival, $this->team, '2027-02-20', [
            'round' => 2,
            'stage' => Stage::Final,
            'bracket_position' => 1,
            'home_score' => 1,
            'away_score' => 1,
            'home_penalties' => 3,
            'away_penalties' => 4,
        ]);

        $response = $this->getJson($this->url())->assertOk();

        $this->assertSame([2, 1], [$response->json('data.0.home_score'), $response->json('data.0.away_score')]);
        $this->assertSame(
            [Stage::Final->value, 1, 3, 4],
            [$response->json('data.1.stage'), $response->json('data.1.bracket_position'), $response->json('data.1.home_penalties'), $response->json('data.1.away_penalties')],
        );
    }

    public function test_a_rival_deleted_later_keeps_its_name(): void
    {
        $this->fixture($this->team, $this->rival, '2027-01-16');
        $this->rival->delete();

        $this->getJson($this->url())->assertOk()->assertJsonPath('data.0.away_team.team_name', 'Halcones');
    }

    public function test_a_tournament_that_is_gone_takes_its_matches_with_it(): void
    {
        $deleted = Tournament::factory()->create();
        $orphan = Tournament::factory()->create();
        $kept = $this->fixture($this->team, $this->rival, '2027-01-16');
        $this->fixture($this->team, $this->rival, '2027-01-17', ['tournament_id' => $deleted->id]);
        $this->fixture($this->team, $this->rival, '2027-01-18', ['tournament_id' => $orphan->id]);

        $deleted->delete();
        $orphan->league->delete();

        $this->getJson($this->url())->assertOk()->assertJsonPath('data.*.id', [$kept->id]);
    }

    public function test_a_team_without_matches_has_an_empty_list(): void
    {
        $this->getJson($this->url())->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_a_team_that_is_gone_returns_404(): void
    {
        $this->fixture($this->team, $this->rival, '2027-01-16');
        $this->team->delete();

        foreach ([$this->url(), '/api/v1/teams/999999/fixtures'] as $url) {
            $this->getJson($url)->assertNotFound()->assertExactJson(['success' => false, 'message' => 'No se encontró el equipo.']);
        }
    }

    public function test_it_takes_few_queries_however_many_matches_there_are(): void
    {
        foreach (range(1, 12) as $round) {
            $this->fixture($this->team, Team::factory()->create(), '2027-01-16', ['round' => $round]);
        }

        $queries = 0;
        DB::listen(function () use (&$queries): void {
            $queries++;
        });

        $this->getJson($this->url())->assertOk()->assertJsonCount(12, 'data');

        // The team, its matches, their home and away teams, and tournaments.
        $this->assertLessThanOrEqual(6, $queries);
    }

    public function test_visitors_are_turned_away(): void
    {
        $this->app['auth']->forgetGuards();

        $this->getJson($this->url())->assertUnauthorized();
    }
}
