<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Enums\Stage;
use App\Enums\TournamentFormat;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SuspensionsTest extends TestCase
{
    use RefreshDatabase;

    private const YELLOW = [1, false];

    private const TWO_YELLOWS = [2, false];

    private const RED = [0, true];

    private const YELLOW_THEN_RED = [1, true];

    /** Soccer, where three yellow cards suspend a player. */
    private Tournament $tournament;

    private User $responsible;

    /** Ana and Beto play for Team Rex. */
    private Team $rex;

    /** Carla plays for Halcones. */
    private Team $halcones;

    private Team $toros;

    private User $ana;

    private User $beto;

    private User $carla;

    /** The day of the next match made: each is a week after the one before. */
    private int $week = 0;

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['tournament_name' => 'Apertura 2027', 'start_date' => '2027-01-02', 'format' => TournamentFormat::DoubleRoundRobin, 'yellow_card_limit' => 3]);
        [$this->rex, $this->halcones, $this->toros] = Team::factory()
            ->count(3)
            ->sequence(['team_name' => 'Team Rex'], ['team_name' => 'Halcones'], ['team_name' => 'Toros'])
            ->create()
            ->all();
        [$this->ana, $this->beto, $this->carla] = User::factory()
            ->count(3)
            ->sequence(['name' => 'Ana'], ['name' => 'Beto'], ['name' => 'Carla'])
            ->create()
            ->all();

        $this->rex->members()->createMany([['user_id' => $this->ana->id], ['user_id' => $this->beto->id]]);
        $this->halcones->members()->create(['user_id' => $this->carla->id]);

        Sanctum::actingAs($this->responsible);
    }

    /**
     * Team Rex's next match, a week after the last one made: against
     * Halcones while they can still meet, and then against a new team.
     * Without cards given it is still to be played; with them, even none,
     * it ended 1–0.
     *
     * @param  array<int, array{0: User, 1: array{0: int, 1: bool}}>|null  $cards  who was shown what
     * @param  array<string, mixed>  $more
     */
    private function match(?array $cards = null, array $more = [], ?Team $rival = null, ?Tournament $tournament = null): Fixture
    {
        $this->week++;
        $tournament ??= $this->tournament;
        // Home and away by turns: two teams meet once each way in a stage.
        $sides = fn (Team $rival): array => 0 === $this->week % 2 ? [$rival, $this->rex] : [$this->rex, $rival];
        [$home, $away] = $sides($rival ?? $this->halcones);

        $haveMet = $tournament->fixtures()
            ->where('stage', $more['stage'] ?? Stage::Regular)
            ->where('home_team_id', $home->id)
            ->where('away_team_id', $away->id)
            ->exists();

        if ($haveMet) {
            [$home, $away] = $sides(Team::factory()->create());
        }

        $fixture = $tournament->fixtures()->create([
            'round' => $this->week,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => now()->setDate(2027, 1, 2)->addWeeks($this->week - 1)->toDateString(),
            ...(null === $cards ? [] : ['home_score' => 1, 'away_score' => 0]),
            ...$more,
        ]);

        foreach ($cards ?? [] as [$user, [$yellow, $red]]) {
            $fixture->players()->create([
                'team_id' => $this->carla->is($user) ? $this->halcones->id : $this->rex->id,
                'user_id' => $user->id,
                'yellow_cards' => $yellow,
                'red_card' => $red,
            ]);
        }

        return $fixture;
    }

    /**
     * Who misses their team's next match, as "Ana 1 sent_off".
     *
     * @return list<string>
     */
    private function suspended(?Tournament $tournament = null): array
    {
        $rows = $this->getJson('/api/v1/tournaments/'.($tournament ?? $this->tournament)->id.'/stats')->assertOk()->json('data.suspended');

        return array_map(fn (array $row): string => sprintf('%s %d %s', $row['player']['name'], $row['matches'], implode('+', $row['reasons'])), $rows);
    }

    /**
     * The players a match lists as having had to miss it.
     *
     * @return list<string>
     */
    private function missed(Fixture $fixture): array
    {
        $teams = $this->getJson("/api/v1/tournaments/{$fixture->tournament_id}/fixtures/{$fixture->id}/stats")->assertOk()->json('data.teams');

        return collect($teams)->flatMap(fn (array $team): array => $team['players'])->where('suspended', true)->pluck('name')->all();
    }

    // Who is suspended

    public function test_nobody_is_suspended_without_cards(): void
    {
        $this->match([]);
        $this->match();

        $this->assertSame([], $this->suspended());
    }

    public function test_a_player_shown_a_red_card_misses_the_next_match(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $this->match();

        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/stats")->assertOk()->assertExactJson(['success' => true, 'data' => [
            'scorers' => [],
            'cards' => [[
                'player' => ['id' => $this->ana->id, 'name' => 'Ana', 'first_name' => null, 'last_name' => null],
                'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                'yellow_cards' => 0,
                'red_cards' => 1,
            ]],
            'suspended' => [[
                'player' => ['id' => $this->ana->id, 'name' => 'Ana', 'first_name' => null, 'last_name' => null],
                'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                'matches' => 1,
                'reasons' => ['sent_off'],
            ]],
        ]]);
    }

    public function test_so_does_one_sent_off_for_two_yellow_cards(): void
    {
        $this->match([[$this->ana, self::TWO_YELLOWS]]);
        $this->match();

        $this->assertSame(['Ana 1 sent_off'], $this->suspended());
    }

    public function test_a_yellow_card_alone_suspends_nobody(): void
    {
        $this->match([[$this->ana, self::YELLOW], [$this->carla, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match();

        $this->assertSame([], $this->suspended());
    }

    public function test_reaching_the_tournaments_limit_of_yellow_cards_suspends(): void
    {
        $this->match([[$this->ana, self::YELLOW], [$this->beto, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW], [$this->beto, self::YELLOW]]);
        $this->match();

        $this->assertSame(['Ana 1 yellow_cards'], $this->suspended());
    }

    public function test_the_yellow_cards_of_a_player_sent_off_for_them_do_not_add_up(): void
    {
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::TWO_YELLOWS]]);
        // Missed. With the two of the second match, this would be the fourth.
        $this->match([]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match();

        $this->assertSame([], $this->suspended());
    }

    public function test_a_yellow_card_before_a_red_one_adds_up(): void
    {
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW_THEN_RED]]);
        $this->match();

        // One match for being sent off, and one for the third yellow card.
        $this->assertSame(['Ana 2 sent_off+yellow_cards'], $this->suspended());
    }

    public function test_a_player_with_two_matches_to_miss_misses_them_one_after_the_other(): void
    {
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW_THEN_RED]]);
        $first = $this->match([]);
        $second = $this->match();

        $this->assertSame(['Ana'], $this->missed($first));
        $this->assertSame(['Ana 1 yellow_cards'], $this->suspended());

        $second->update(['home_score' => 0, 'away_score' => 0]);
        $this->match();

        $this->assertSame(['Ana'], $this->missed($second));
        $this->assertSame([], $this->suspended());
    }

    public function test_the_count_goes_on_and_suspends_again_each_time_it_reaches_the_limit(): void
    {
        foreach (range(1, 3) as $match) {
            $this->match([[$this->ana, self::YELLOW]]);
        }

        // The fourth and fifth: missing a match doesn't start the count again.
        $this->match([]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $next = $this->match();
        $this->assertSame([], $this->suspended());

        $next->update(['home_score' => 2, 'away_score' => 2]);
        $next->players()->create(['team_id' => $this->rex->id, 'user_id' => $this->ana->id, 'yellow_cards' => 1]);
        $this->match();

        $this->assertSame(['Ana 1 yellow_cards'], $this->suspended());
    }

    public function test_a_tournament_without_a_limit_only_suspends_the_players_sent_off(): void
    {
        $this->tournament->update(['yellow_card_limit' => null]);

        foreach (range(1, 6) as $match) {
            $this->match([[$this->ana, self::YELLOW]]);
        }

        $this->match([[$this->beto, self::RED]]);
        $this->match();

        $this->assertSame(['Beto 1 sent_off'], $this->suspended());
    }

    public function test_changing_the_limit_changes_who_is_suspended(): void
    {
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match();
        $this->assertSame([], $this->suspended());

        $this->tournament->update(['yellow_card_limit' => 2]);

        $this->assertSame(['Ana 1 yellow_cards'], $this->suspended());
    }

    // The match they miss

    public function test_a_suspension_is_over_once_the_teams_next_match_has_a_result(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $missed = $this->match([]);
        $this->match();

        $this->assertSame([], $this->suspended());
        $this->assertSame(['Ana'], $this->missed($missed));
    }

    public function test_only_the_match_after_the_card_is_missed(): void
    {
        $before = $this->match([]);
        $shown = $this->match([[$this->ana, self::RED]]);
        $missed = $this->match([]);
        $after = $this->match([]);

        $this->assertSame([], $this->missed($before));
        $this->assertSame([], $this->missed($shown));
        $this->assertSame(['Ana'], $this->missed($missed));
        $this->assertSame([], $this->missed($after));
    }

    public function test_matches_count_in_the_order_they_are_played_not_the_one_they_were_made_in(): void
    {
        // Made first, played last.
        $last = $this->match([], ['match_date' => '2027-03-01']);
        $this->match([[$this->ana, self::RED]]);
        $this->match();

        $this->assertSame([], $this->suspended());
        $this->assertSame(['Ana'], $this->missed($last));
    }

    public function test_a_match_without_a_result_is_not_missed_yet(): void
    {
        $this->match([[$this->ana, self::RED]]);
        // Postponed: the day it keeps passed, and it wasn't played.
        $postponed = $this->match();
        $postponed->forceFill(['postponed_at' => now()])->save();
        $played = $this->match([]);

        $this->assertSame([], $this->missed($postponed));
        $this->assertSame(['Ana'], $this->missed($played));
    }

    public function test_a_match_a_team_did_not_show_up_to_counts_as_missed(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $this->match([], ['home_score' => 3, 'away_score' => 0, 'no_show_team_id' => $this->halcones->id]);
        $this->match();

        $this->assertSame([], $this->suspended());
    }

    public function test_the_match_missed_is_the_teams_own_next_one(): void
    {
        $this->match([[$this->carla, self::RED]]);
        // Team Rex plays twice before Halcones plays again.
        $this->match([], [], $this->toros);
        $this->match([], [], $this->toros);
        $missed = $this->match([]);
        $this->match();

        $this->assertSame(['Carla'], $this->missed($missed));
        $this->assertSame([], $this->suspended());
    }

    public function test_a_player_noted_in_the_match_they_had_to_miss_is_still_marked(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $played = $this->match([[$this->ana, self::YELLOW]]);

        Sanctum::actingAs($this->carla);

        $this->assertSame(['Ana'], $this->missed($played));
    }

    public function test_a_team_with_no_match_left_has_nobody_suspended(): void
    {
        $this->match([[$this->ana, self::RED], [$this->carla, self::RED]]);
        $this->assertSame([], $this->suspended());

        // Team Rex goes on to play Toros. Halcones has nobody left to play.
        $this->match(null, [], $this->toros);

        $this->assertSame(['Ana 1 sent_off'], $this->suspended());
    }

    // The playoffs

    public function test_the_count_of_yellow_cards_starts_again_in_the_playoffs(): void
    {
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]], ['stage' => Stage::Semifinals, 'bracket_position' => 1]);
        $this->match(null, ['stage' => Stage::Final, 'bracket_position' => 1]);

        $this->assertSame([], $this->suspended());
    }

    public function test_yellow_cards_add_up_over_the_playoffs(): void
    {
        foreach ([Stage::RoundOf16, Stage::Quarterfinals, Stage::Semifinals] as $stage) {
            $this->match([[$this->ana, self::YELLOW]], ['stage' => $stage, 'bracket_position' => 1]);
        }

        $this->match(null, ['stage' => Stage::Final, 'bracket_position' => 1]);

        $this->assertSame(['Ana 1 yellow_cards'], $this->suspended());
    }

    public function test_a_match_still_to_be_missed_is_missed_in_the_playoffs(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $this->match(null, ['stage' => Stage::Semifinals, 'bracket_position' => 1]);

        $this->assertSame(['Ana 1 sent_off'], $this->suspended());
    }

    // Who is listed

    public function test_they_go_by_team_and_then_by_name(): void
    {
        $this->match([[$this->beto, self::RED], [$this->carla, self::TWO_YELLOWS], [$this->ana, self::RED]]);
        $this->match();

        $this->assertSame(['Carla 1 sent_off', 'Ana 1 sent_off', 'Beto 1 sent_off'], $this->suspended());
    }

    public function test_anyone_signed_in_sees_them(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $this->match();

        Sanctum::actingAs(User::factory()->create());

        $this->assertSame(['Ana 1 sent_off'], $this->suspended());
    }

    public function test_a_player_dropped_from_the_team_is_no_longer_listed(): void
    {
        $this->match([[$this->ana, self::RED], [$this->beto, self::RED]]);
        $this->match();
        $this->rex->members()->where('user_id', $this->ana->id)->delete();

        $this->assertSame(['Beto 1 sent_off'], $this->suspended());
    }

    public function test_the_players_of_a_deleted_team_are_not_listed(): void
    {
        $this->match([[$this->ana, self::RED], [$this->carla, self::RED]]);
        $this->match();
        $this->rex->delete();

        $this->assertSame(['Carla 1 sent_off'], $this->suspended());
    }

    public function test_cards_in_another_tournament_do_not_count(): void
    {
        $other = Tournament::factory()->for($this->tournament->league)->create(['yellow_card_limit' => 3]);
        $this->match([[$this->ana, self::RED]], [], null, $other);
        $this->match([[$this->beto, self::YELLOW]], [], null, $other);
        $this->match([[$this->beto, self::YELLOW]]);
        $this->match([[$this->beto, self::YELLOW]]);
        $this->match();

        $this->assertSame([], $this->suspended());
    }

    public function test_a_player_counts_apart_for_each_team(): void
    {
        // Ana also plays for Halcones, and was shown the cards there.
        $this->halcones->members()->create(['user_id' => $this->ana->id]);
        $shown = $this->match([]);
        $shown->players()->create(['team_id' => $this->halcones->id, 'user_id' => $this->ana->id, 'red_card' => true]);
        $this->match();

        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/stats")
            ->assertOk()
            ->assertJsonCount(1, 'data.suspended')
            ->assertJsonPath('data.suspended.0.team.team_name', 'Halcones');
    }

    // Through the API, as the league's responsible user notes them

    public function test_noting_a_card_suspends_and_taking_it_back_does_not(): void
    {
        $shown = $this->match([]);
        $this->match();
        $url = "/api/v1/tournaments/{$this->tournament->id}/fixtures/{$shown->id}";

        $this->putJson("{$url}/stats", ['players' => [['team_id' => $this->rex->id, 'user_id' => $this->ana->id, 'red_card' => true]]])->assertOk();
        $this->assertSame(['Ana 1 sent_off'], $this->suspended());

        $this->putJson("{$url}/stats", ['players' => []])->assertOk();
        $this->assertSame([], $this->suspended());

        $this->putJson("{$url}/stats", ['players' => [['team_id' => $this->rex->id, 'user_id' => $this->ana->id, 'yellow_cards' => 2]]])->assertOk();
        $this->assertSame(['Ana 1 sent_off'], $this->suspended());

        // Without its result, the match has no cards.
        $this->deleteJson("{$url}/result")->assertOk();
        $this->assertSame([], $this->suspended());
    }

    public function test_the_responsible_user_sees_who_had_to_miss_a_match_in_its_roster(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $played = $this->match([]);

        $players = $this->getJson("/api/v1/tournaments/{$this->tournament->id}/fixtures/{$played->id}/stats")->assertOk()->json('data.teams.1.players');

        $this->assertSame([['Ana', true], ['Beto', false]], array_map(fn (array $player): array => [$player['name'], $player['suspended']], $players));
    }

    // American football has no cards, so nobody is suspended

    public function test_american_football_suspends_nobody(): void
    {
        $football = Tournament::factory()->for($this->tournament->league)->create(['sport' => Sport::AmericanFootball]);
        $this->assertNull($football->yellow_card_limit);

        // Cards that got there somehow: the API never keeps them for it.
        $shown = $this->match([[$this->ana, self::RED], [$this->beto, self::TWO_YELLOWS], [$this->carla, self::YELLOW]], [], null, $football);
        $next = $this->match([[$this->carla, self::YELLOW]], [], null, $football);
        $this->match(null, [], null, $football);

        $this->assertSame([], $this->suspended($football));
        $this->assertSame([], $this->missed($shown));
        $this->assertSame([], $this->missed($next));
        $this->getJson("/api/v1/teams/{$this->rex->id}/suspensions")->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_american_football_does_not_keep_the_cards_sent(): void
    {
        $football = Tournament::factory()->for($this->tournament->league)->create(['sport' => Sport::AmericanFootball]);
        $played = $this->match([], ['home_score' => 21, 'away_score' => 14], null, $football);
        $this->match(null, [], null, $football);

        $this->putJson("/api/v1/tournaments/{$football->id}/fixtures/{$played->id}/stats", [
            'players' => [['team_id' => $this->rex->id, 'user_id' => $this->ana->id, 'scores' => 7, 'yellow_cards' => 2, 'red_card' => true]],
        ])->assertOk()->assertJsonPath('data.teams.0.players.0.suspended', false);

        $this->assertSame([], $this->suspended($football));
    }

    public function test_a_tournament_that_becomes_american_football_suspends_nobody(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $this->match();
        $this->assertSame(['Ana 1 sent_off'], $this->suspended());

        $this->tournament->update(['sport' => Sport::AmericanFootball]);

        $this->assertSame([], $this->suspended());
    }

    // A team's suspended players

    public function test_a_team_lists_its_suspended_players_by_tournament(): void
    {
        $other = Tournament::factory()->for($this->tournament->league)->create(['tournament_name' => 'Copa 2027']);
        $this->match([[$this->ana, self::RED], [$this->carla, self::RED]]);
        $this->match();
        $this->match([[$this->beto, self::TWO_YELLOWS], [$this->ana, self::YELLOW]], [], null, $other);
        $this->match(null, [], null, $other);

        Sanctum::actingAs($this->carla);

        $this->getJson("/api/v1/teams/{$this->rex->id}/suspensions")->assertOk()->assertExactJson(['success' => true, 'data' => [
            [
                'tournament' => ['id' => $this->tournament->id, 'league_id' => $this->tournament->league_id, 'tournament_name' => 'Apertura 2027'],
                'player' => ['id' => $this->ana->id, 'name' => 'Ana', 'first_name' => null, 'last_name' => null],
                'matches' => 1,
                'reasons' => ['sent_off'],
            ],
            [
                'tournament' => ['id' => $other->id, 'league_id' => $other->league_id, 'tournament_name' => 'Copa 2027'],
                'player' => ['id' => $this->beto->id, 'name' => 'Beto', 'first_name' => null, 'last_name' => null],
                'matches' => 1,
                'reasons' => ['sent_off'],
            ],
        ]]);

        $this->getJson("/api/v1/teams/{$this->halcones->id}/suspensions")
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.player.name', 'Carla');
        $this->getJson("/api/v1/teams/{$this->toros->id}/suspensions")->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_a_team_has_none_in_tournaments_that_are_gone_or_over(): void
    {
        $gone = Tournament::factory()->create();
        $orphan = Tournament::factory()->create();
        $over = Tournament::factory()->for($this->tournament->league)->create();

        foreach ([$gone, $orphan] as $tournament) {
            $this->match([[$this->ana, self::RED]], [], null, $tournament);
            $this->match(null, [], null, $tournament);
        }

        $this->match([[$this->ana, self::RED]], [], null, $over);
        $gone->delete();
        $orphan->league->delete();

        $this->getJson("/api/v1/teams/{$this->rex->id}/suspensions")->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_a_teams_suspensions_require_authentication(): void
    {
        $this->app['auth']->forgetGuards();

        $this->getJson("/api/v1/teams/{$this->rex->id}/suspensions")->assertUnauthorized();
    }

    public function test_a_team_that_does_not_exist_has_none(): void
    {
        $this->getJson('/api/v1/teams/999999/suspensions')
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'No se encontró el equipo.']);

        $this->rex->delete();
        $this->getJson("/api/v1/teams/{$this->rex->id}/suspensions")->assertNotFound();
        $this->getJson('/api/v1/teams/abc/suspensions')->assertNotFound();
    }

    // What a player is told of their own

    /**
     * What the signed-in user is told: their own as "Apertura 2027, Team
     * Rex: 1 sent_off", and a player's of a team they captain as
     * "Apertura 2027, Team Rex: Ana 1 sent_off".
     *
     * @return list<string>
     */
    private function told(User $user): array
    {
        Sanctum::actingAs($user);

        $rows = $this->getJson('/api/v1/user/suspensions')->assertOk()->json('data');

        return array_map(fn (array $row): string => sprintf('%s, %s: %s%d %s', $row['tournament']['tournament_name'], $row['team']['team_name'], $row['own'] ? '' : $row['player']['name'].' ', $row['matches'], implode('+', $row['reasons'])), $rows);
    }

    public function test_a_player_is_told_of_the_matches_they_have_to_miss(): void
    {
        $other = Tournament::factory()->for($this->tournament->league)->create(['tournament_name' => 'Copa 2027']);
        $shown = $this->match([[$this->ana, self::RED], [$this->carla, self::RED]]);
        $this->match();
        $this->match([[$this->beto, self::YELLOW]], [], null, $other);
        $inCup = $this->match([[$this->ana, self::TWO_YELLOWS]], [], null, $other);
        $this->match(null, [], null, $other);

        Sanctum::actingAs($this->ana);

        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertExactJson(['success' => true, 'data' => [
            [
                'tournament' => ['id' => $this->tournament->id, 'league_id' => $this->tournament->league_id, 'tournament_name' => 'Apertura 2027'],
                'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                'player' => ['id' => $this->ana->id, 'name' => 'Ana', 'first_name' => null, 'last_name' => null],
                'matches' => 1,
                'reasons' => ['sent_off'],
                'fixture_id' => $shown->id,
                'own' => true,
            ],
            [
                'tournament' => ['id' => $other->id, 'league_id' => $other->league_id, 'tournament_name' => 'Copa 2027'],
                'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                'player' => ['id' => $this->ana->id, 'name' => 'Ana', 'first_name' => null, 'last_name' => null],
                'matches' => 1,
                'reasons' => ['sent_off'],
                'fixture_id' => $inCup->id,
                'own' => true,
            ],
        ]]);

        $this->assertSame(['Apertura 2027, Halcones: 1 sent_off'], $this->told($this->carla));
        // Only of their own: not of their teammates, nor of a league's players.
        $this->assertSame([], $this->told($this->beto));
        $this->assertSame([], $this->told($this->responsible));
    }

    public function test_a_captain_is_told_of_the_players_of_their_team(): void
    {
        $first = $this->match([[$this->ana, self::RED], [$this->carla, self::RED]]);
        $second = $this->match([[$this->beto, self::TWO_YELLOWS]]);
        $this->match();

        // Ana missed the second match: only Beto is left, and Carla is
        // the rival's.
        $captain = $this->rex->captain;
        $this->assertSame(['Apertura 2027, Team Rex: Beto 1 sent_off'], $this->told($captain));

        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertExactJson(['success' => true, 'data' => [[
            'tournament' => ['id' => $this->tournament->id, 'league_id' => $this->tournament->league_id, 'tournament_name' => 'Apertura 2027'],
            'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
            'player' => ['id' => $this->beto->id, 'name' => 'Beto', 'first_name' => null, 'last_name' => null],
            'matches' => 1,
            'reasons' => ['sent_off'],
            'fixture_id' => $second->id,
            'own' => false,
        ]]]);
        $this->assertNotSame($first->id, $second->id);
    }

    public function test_a_captain_is_told_of_each_player_by_team_and_then_by_name(): void
    {
        $captain = $this->rex->captain;
        $this->halcones->update(['captain_user_id' => $captain->id]);
        $this->match([[$this->beto, self::RED], [$this->ana, self::TWO_YELLOWS], [$this->carla, self::RED]]);
        $this->match();

        $this->assertSame([
            'Apertura 2027, Halcones: Carla 1 sent_off',
            'Apertura 2027, Team Rex: Ana 1 sent_off',
            'Apertura 2027, Team Rex: Beto 1 sent_off',
        ], $this->told($captain));
    }

    public function test_a_captain_who_also_plays_is_told_of_their_own_once(): void
    {
        $this->rex->update(['captain_user_id' => $this->ana->id]);
        $this->match([[$this->ana, self::RED], [$this->beto, self::RED], [$this->carla, self::RED]]);
        $this->match();

        // Theirs as their own, and their teammate's as the captain.
        $this->assertSame(['Apertura 2027, Team Rex: 1 sent_off', 'Apertura 2027, Team Rex: Beto 1 sent_off'], $this->told($this->ana));
        // A player who isn't the captain is told of nobody else.
        $this->assertSame(['Apertura 2027, Team Rex: 1 sent_off'], $this->told($this->beto));
    }

    public function test_a_captain_is_told_nothing_once_it_is_over_or_the_team_is_no_longer_theirs(): void
    {
        $captain = $this->rex->captain;
        $over = Tournament::factory()->for($this->tournament->league)->create();
        // No match left to miss it in.
        $this->match([[$this->ana, self::RED]], [], null, $over);
        $this->assertSame([], $this->told($captain));

        $this->match([[$this->ana, self::RED], [$this->beto, self::RED]]);
        $next = $this->match();
        $this->assertSame(['Apertura 2027, Team Rex: Ana 1 sent_off', 'Apertura 2027, Team Rex: Beto 1 sent_off'], $this->told($captain));

        // A player dropped from the team is no longer theirs to field.
        $this->rex->members()->where('user_id', $this->ana->id)->delete();
        $this->assertSame(['Apertura 2027, Team Rex: Beto 1 sent_off'], $this->told($captain));

        // Somebody else captains the team now.
        $this->rex->update(['captain_user_id' => User::factory()->create()->id]);
        $this->assertSame([], $this->told($captain));
        $this->assertSame(['Apertura 2027, Team Rex: Beto 1 sent_off'], $this->told($this->rex->refresh()->captain));

        // Missed.
        $next->update(['home_score' => 0, 'away_score' => 0]);
        $this->assertSame([], $this->told($this->rex->captain));
    }

    public function test_the_captain_of_a_deleted_team_is_told_nothing(): void
    {
        $captain = $this->rex->captain;
        $this->match([[$this->ana, self::RED]]);
        $this->match();
        $this->rex->delete();

        $this->assertSame([], $this->told($captain));
    }

    public function test_a_captain_of_american_football_is_told_nothing(): void
    {
        $football = Tournament::factory()->for($this->tournament->league)->create(['sport' => Sport::AmericanFootball]);
        // Cards that got there somehow: the API never keeps them for it.
        $this->match([[$this->ana, self::RED], [$this->beto, self::TWO_YELLOWS]], [], null, $football);
        $this->match(null, [], null, $football);

        $this->assertSame([], $this->told($this->rex->captain));
    }

    public function test_a_leagues_responsible_user_is_not_told_of_its_players(): void
    {
        $this->match([[$this->ana, self::RED]]);
        $this->match();

        $this->assertSame([], $this->told($this->responsible));
    }

    public function test_each_suspension_comes_with_the_match_where_it_was_earned(): void
    {
        $first = $this->match([[$this->ana, self::RED]]);
        $this->match();
        Sanctum::actingAs($this->ana);
        $this->getJson('/api/v1/user/suspensions')->assertJsonPath('data.0.fixture_id', $first->id);

        // Missed, and sent off again two matches later: another suspension.
        Fixture::query()->whereNull('home_score')->update(['home_score' => 1, 'away_score' => 0]);
        $this->assertSame([], $this->told($this->ana));
        $again = $this->match([[$this->ana, self::TWO_YELLOWS]]);
        $this->match();

        $this->getJson('/api/v1/user/suspensions')
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.fixture_id', $again->id)
            ->assertJsonPath('data.0.matches', 1);
    }

    public function test_a_longer_suspension_is_the_same_one_until_it_is_over(): void
    {
        $this->match([[$this->ana, self::YELLOW]]);
        $this->match([[$this->ana, self::YELLOW]]);
        // The third yellow card and a red one: two matches.
        $shown = $this->match([[$this->ana, self::YELLOW_THEN_RED]]);
        $this->match();
        $this->assertSame(['Apertura 2027, Team Rex: 2 sent_off+yellow_cards'], $this->told($this->ana));
        $this->getJson('/api/v1/user/suspensions')->assertJsonPath('data.0.fixture_id', $shown->id);

        Fixture::query()->whereNull('home_score')->update(['home_score' => 1, 'away_score' => 0]);
        $this->match();

        $this->assertSame(['Apertura 2027, Team Rex: 1 yellow_cards'], $this->told($this->ana));
        $this->getJson('/api/v1/user/suspensions')->assertJsonPath('data.0.fixture_id', $shown->id);
    }

    public function test_a_player_is_told_for_each_team_they_play_on(): void
    {
        // Ana also plays for Halcones, and was sent off with both.
        $this->halcones->members()->create(['user_id' => $this->ana->id]);
        $shown = $this->match([[$this->ana, self::RED]]);
        $shown->players()->create(['team_id' => $this->halcones->id, 'user_id' => $this->ana->id, 'yellow_cards' => 2]);
        $this->match();

        $this->assertSame(['Apertura 2027, Halcones: 1 sent_off', 'Apertura 2027, Team Rex: 1 sent_off'], $this->told($this->ana));
    }

    public function test_a_player_is_told_nothing_once_it_is_over_or_no_longer_theirs(): void
    {
        $gone = Tournament::factory()->create();
        $orphan = Tournament::factory()->create();
        $over = Tournament::factory()->for($this->tournament->league)->create();

        foreach ([$gone, $orphan] as $tournament) {
            $this->match([[$this->ana, self::RED]], [], null, $tournament);
            $this->match(null, [], null, $tournament);
        }

        // No match left to miss it in.
        $this->match([[$this->ana, self::RED]], [], null, $over);
        $gone->delete();
        $orphan->league->delete();
        $this->assertSame([], $this->told($this->ana));

        $this->match([[$this->ana, self::RED], [$this->beto, self::RED], [$this->carla, self::RED]]);
        $this->match();
        $this->assertSame(['Apertura 2027, Team Rex: 1 sent_off'], $this->told($this->ana));

        // Dropped from the team, or the team deleted.
        $this->rex->members()->where('user_id', $this->ana->id)->delete();
        $this->assertSame([], $this->told($this->ana));
        $this->halcones->delete();
        $this->assertSame([], $this->told($this->carla));
        $this->assertSame(['Apertura 2027, Team Rex: 1 sent_off'], $this->told($this->beto));
    }

    public function test_a_player_of_american_football_is_told_nothing(): void
    {
        $football = Tournament::factory()->for($this->tournament->league)->create(['sport' => Sport::AmericanFootball]);
        // Cards that got there somehow: the API never keeps them for it.
        $this->match([[$this->ana, self::RED], [$this->beto, self::TWO_YELLOWS]], [], null, $football);
        $this->match(null, [], null, $football);

        $this->assertSame([], $this->told($this->ana));
        $this->assertSame([], $this->told($this->beto));

        // And nothing more once a tournament becomes it.
        $this->match([[$this->ana, self::RED]]);
        $this->match();
        $this->assertSame(['Apertura 2027, Team Rex: 1 sent_off'], $this->told($this->ana));
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $this->assertSame([], $this->told($this->ana));
    }

    public function test_a_players_own_suspensions_require_authentication(): void
    {
        $this->app['auth']->forgetGuards();

        $this->getJson('/api/v1/user/suspensions')->assertUnauthorized();
    }

    public function test_telling_a_player_takes_few_queries_however_many_matches_there_are(): void
    {
        foreach (range(1, 12) as $match) {
            $this->match([[$this->ana, self::YELLOW], [$this->beto, self::YELLOW]]);
        }

        $this->match();
        $this->assertSame(['Apertura 2027, Team Rex: 1 yellow_cards'], $this->told($this->ana));
        $this->assertQueryCountAtMost(10, fn () => $this->getJson('/api/v1/user/suspensions')->assertOk());

        $this->assertCount(2, $this->told($this->rex->captain));
        $this->assertQueryCountAtMost(10, fn () => $this->getJson('/api/v1/user/suspensions')->assertOk());
    }

    public function test_it_takes_few_queries_however_many_matches_there_are(): void
    {
        foreach (range(1, 12) as $match) {
            $this->match([[$this->ana, self::YELLOW], [$this->beto, self::YELLOW]]);
        }

        $this->match();

        $this->assertSame(['Ana 1 yellow_cards', 'Beto 1 yellow_cards'], $this->suspended());
        $this->assertQueryCountAtMost(16, fn () => $this->getJson("/api/v1/tournaments/{$this->tournament->id}/stats")->assertOk());
    }

    private function assertQueryCountAtMost(int $most, callable $request): void
    {
        $queries = 0;
        DB::listen(function () use (&$queries): void {
            $queries++;
        });

        $request();

        $this->assertLessThanOrEqual($most, $queries);
    }
}
