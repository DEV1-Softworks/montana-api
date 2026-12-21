<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Enums\Stage;
use App\Enums\TournamentFormat;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Profile;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PlayerStatsTest extends TestCase
{
    use RefreshDatabase;

    private Tournament $tournament;

    private User $responsible;

    private Team $rex;

    private Team $halcones;

    /** Team Rex 3–1 Halcones. */
    private Fixture $fixture;

    /** Ana and Beto play for Team Rex. */
    private User $ana;

    private User $beto;

    /** Carla plays for Halcones. */
    private User $carla;

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);
        [$this->rex, $this->halcones] = Team::factory()
            ->count(2)
            ->sequence(['team_name' => 'Team Rex'], ['team_name' => 'Halcones'])
            ->create()
            ->all();
        [$this->ana, $this->beto, $this->carla] = User::factory()
            ->count(3)
            ->sequence(['name' => 'Ana'], ['name' => 'Beto'], ['name' => 'Carla'])
            ->create()
            ->all();

        $this->rex->members()->createMany([['user_id' => $this->beto->id], ['user_id' => $this->ana->id]]);
        $this->halcones->members()->create(['user_id' => $this->carla->id]);
        $this->fixture = $this->match($this->rex, $this->halcones, 3, 1);

        Sanctum::actingAs($this->responsible);
    }

    /**
     * @param  array<string, mixed>  $more
     */
    private function match(Team $home, Team $away, ?int $homeScore, ?int $awayScore, array $more = []): Fixture
    {
        return $this->tournament->fixtures()->create([
            'round' => 1,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => '2027-01-16',
            'home_score' => $homeScore,
            'away_score' => $awayScore,
            ...$more,
        ]);
    }

    private function url(string $rest = '/stats'): string
    {
        return "/api/v1/tournaments/{$this->tournament->id}{$rest}";
    }

    private function matchUrl(?Fixture $fixture = null, string $what = 'stats'): string
    {
        return $this->url('/fixtures/'.($fixture ?? $this->fixture)->id.'/'.$what);
    }

    /**
     * What a player did, as it is sent.
     *
     * @return array<string, mixed>
     */
    private function line(Team $team, User $user, int $scores = 0, int $yellow = 0, bool $red = false): array
    {
        return ['team_id' => $team->id, 'user_id' => $user->id, 'scores' => $scores, 'yellow_cards' => $yellow, 'red_card' => $red];
    }

    /**
     * @param  list<array<string, mixed>>  $players
     */
    private function save(array $players, ?Fixture $fixture = null): TestResponse
    {
        return $this->putJson($this->matchUrl($fixture), ['players' => $players]);
    }

    /**
     * A player as a match lists them.
     *
     * @return array<string, mixed>
     */
    private function listed(User $user, int $scores = 0, int $yellow = 0, bool $red = false): array
    {
        return ['id' => $user->id, 'name' => $user->name, 'first_name' => null, 'last_name' => null, 'scores' => $scores, 'yellow_cards' => $yellow, 'red_card' => $red, 'suspended' => false];
    }

    /**
     * The players a match lists, by team: "Ana 2/1/0" is two goals and a
     * yellow card.
     *
     * @return array<string, list<string>>
     */
    private function sheet(TestResponse $response): array
    {
        return collect($response->json('data.teams'))->mapWithKeys(fn (array $team): array => [
            $team['team_name'] => array_map(
                fn (array $player): string => sprintf('%s %d/%d/%d', $player['name'], $player['scores'], $player['yellow_cards'], $player['red_card']),
                $team['players'],
            ),
        ])->all();
    }

    // Noting them

    public function test_the_responsible_user_notes_who_scored_and_who_was_shown_a_card(): void
    {
        $this->save([
            $this->line($this->rex, $this->ana, 2, 1),
            $this->line($this->rex, $this->beto, 0, 0, true),
            $this->line($this->halcones, $this->carla, 1),
        ])->assertOk()->assertExactJson([
            'success' => true,
            'message' => 'Datos de los jugadores guardados correctamente.',
            'data' => [
                'fixture_id' => $this->fixture->id,
                'teams' => [
                    ['id' => $this->rex->id, 'team_name' => 'Team Rex', 'players' => [
                        $this->listed($this->ana, 2, 1),
                        $this->listed($this->beto, 0, 0, true),
                    ]],
                    ['id' => $this->halcones->id, 'team_name' => 'Halcones', 'players' => [$this->listed($this->carla, 1)]],
                ],
            ],
        ]);

        $this->assertSame($this->getJson($this->matchUrl())->json('data'), $this->save([
            $this->line($this->rex, $this->ana, 2, 1),
            $this->line($this->rex, $this->beto, 0, 0, true),
            $this->line($this->halcones, $this->carla, 1),
        ])->json('data'));
    }

    public function test_the_responsible_user_gets_every_player_to_pick_from(): void
    {
        $nobody = Team::factory()->create(['team_name' => 'Toros']);
        $other = $this->match($nobody, $this->rex, 0, 0);

        $this->assertSame(['Team Rex' => ['Ana 0/0/0', 'Beto 0/0/0'], 'Halcones' => ['Carla 0/0/0']], $this->sheet($this->getJson($this->matchUrl())->assertOk()));
        // The home team first. One without players has none to list.
        $this->assertSame(['Toros' => [], 'Team Rex' => ['Ana 0/0/0', 'Beto 0/0/0']], $this->sheet($this->getJson($this->matchUrl($other))));
    }

    public function test_anyone_else_only_sees_the_players_with_something_to_their_name(): void
    {
        $this->save([$this->line($this->rex, $this->beto, 1)])->assertOk();
        Sanctum::actingAs($this->carla);

        $response = $this->getJson($this->matchUrl())->assertOk();

        $this->assertSame(['Team Rex' => ['Beto 1/0/0'], 'Halcones' => []], $this->sheet($response));
        // Names only, as teammates see each other.
        $this->assertSame(['id', 'name', 'first_name', 'last_name', 'scores', 'yellow_cards', 'red_card', 'suspended'], array_keys($response->json('data.teams.0.players.0')));
    }

    public function test_players_go_by_the_name_on_their_profile(): void
    {
        Profile::factory()->for($this->ana)->create(['first_name' => 'Zoé', 'last_name' => 'Álvarez']);
        Profile::factory()->for($this->beto)->create(['first_name' => 'Ángel', 'last_name' => 'Zavala']);

        $response = $this->getJson($this->matchUrl())->assertOk();

        // Whatever their accents: Ángel before Zoé.
        $this->assertSame(['Beto 0/0/0', 'Ana 0/0/0'], $this->sheet($response)['Team Rex']);
        $this->assertSame(['Ángel', 'Zavala'], [$response->json('data.teams.0.players.0.first_name'), $response->json('data.teams.0.players.0.last_name')]);
    }

    public function test_saving_replaces_what_was_noted(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 2, 1), $this->line($this->halcones, $this->carla, 1)])->assertOk();

        $response = $this->save([$this->line($this->rex, $this->beto, 3)])->assertOk();

        $this->assertSame(['Team Rex' => ['Ana 0/0/0', 'Beto 3/0/0'], 'Halcones' => ['Carla 0/0/0']], $this->sheet($response));
        $this->assertSame(1, $this->fixture->players()->count());

        // An empty list takes it all back.
        $this->save([])->assertOk();
        $this->assertSame(0, $this->fixture->players()->count());
    }

    public function test_players_with_nothing_to_their_name_are_left_out(): void
    {
        $this->save([
            $this->line($this->rex, $this->ana),
            ['team_id' => $this->rex->id, 'user_id' => $this->beto->id],
            ['team_id' => $this->halcones->id, 'user_id' => $this->carla->id, 'yellow_cards' => '2'],
        ])->assertOk();

        $this->assertSame([[$this->carla->id, 0, 2, false]], $this->fixture->players()->get()->map(fn ($player): array => [
            $player->user_id, $player->scores, $player->yellow_cards, $player->red_card,
        ])->all());
    }

    public function test_the_schedule_says_which_matches_have_something_noted(): void
    {
        $other = $this->match($this->halcones, $this->rex, 0, 0);
        $this->save([$this->line($this->rex, $this->ana, 1)])->assertOk();

        $noted = collect($this->getJson($this->url('/fixtures'))->assertOk()->json('data'))->pluck('has_stats', 'id')->all();

        $this->assertSame([$this->fixture->id => true, $other->id => false], $noted);
    }

    public function test_a_player_who_left_keeps_what_they_did(): void
    {
        $this->save([$this->line($this->rex, $this->beto, 1)])->assertOk();
        $this->rex->members()->where('user_id', $this->beto->id)->delete();
        $this->rex->members()->where('user_id', $this->ana->id)->delete();

        // Beto can still be sent with the rest; Ana, with nothing noted, can't be added.
        $response = $this->save([$this->line($this->rex, $this->beto, 2)])->assertOk();
        $this->assertSame(['Beto 2/0/0'], $this->sheet($response)['Team Rex']);

        $this->save([$this->line($this->rex, $this->beto, 2), $this->line($this->rex, $this->ana, 1)])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['players' => ['Solo se pueden registrar jugadores de los equipos del partido.']]]);
    }

    // What can be noted

    public function test_the_match_needs_a_result_first(): void
    {
        $pending = $this->match($this->halcones, $this->rex, null, null);

        $this->save([$this->line($this->rex, $this->ana, 1)], $pending)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Registra primero el resultado del partido.']);
    }

    public function test_a_match_a_team_missed_has_nothing_to_note(): void
    {
        $missed = $this->match($this->halcones, $this->rex, 0, 3, ['no_show_team_id' => $this->halcones->id]);

        $this->save([$this->line($this->rex, $this->ana, 1)], $missed)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Este partido no se jugó: no hay nada que registrar de sus jugadores.']);
    }

    public function test_a_teams_players_cannot_score_more_than_it_did(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 2), $this->line($this->rex, $this->beto, 2)])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['players' => ['Team Rex anotó 3 en el partido: sus jugadores no pueden sumar más goles.']]]);
        $this->save([$this->line($this->halcones, $this->carla, 2)])
            ->assertBadRequest()
            ->assertJsonPath('error.players.0', 'Halcones anotó 1 en el partido: sus jugadores no pueden sumar más goles.');
        $this->assertSame(0, $this->fixture->players()->count());

        // Fewer is fine: own goals, and players nobody noted.
        $this->save([$this->line($this->rex, $this->ana, 2), $this->line($this->rex, $this->beto, 1)])->assertOk();
    }

    /**
     * @return array<string, array{0: string, 1: string}>
     */
    public static function badPlayersProvider(): array
    {
        return [
            'a team that is not playing' => ['{"team_id": 999, "user_id": %ana%, "scores": 1}', 'players.0.team_id'],
            'the other team' => ['{"team_id": %halcones%, "user_id": %ana%, "scores": 1}', 'players'],
            'someone who is not a player' => ['{"team_id": %rex%, "user_id": %carla%, "scores": 1}', 'players'],
            'nobody' => ['{"team_id": %rex%}', 'players.0.user_id'],
            'too many goals' => ['{"team_id": %rex%, "user_id": %ana%, "scores": 100}', 'players.0.scores'],
            'fewer than none' => ['{"team_id": %rex%, "user_id": %ana%, "scores": -1}', 'players.0.scores'],
            'three yellow cards' => ['{"team_id": %rex%, "user_id": %ana%, "yellow_cards": 3}', 'players.0.yellow_cards'],
            'a red card that is not yes or no' => ['{"team_id": %rex%, "user_id": %ana%, "red_card": "roja"}', 'players.0.red_card'],
            'something that is not a player' => ['"Ana"', 'players.0'],
        ];
    }

    #[DataProvider('badPlayersProvider')]
    public function test_only_the_players_of_the_match_can_be_noted(string $player, string $field): void
    {
        $ids = ['%rex%' => $this->rex->id, '%halcones%' => $this->halcones->id, '%ana%' => $this->ana->id, '%carla%' => $this->carla->id];

        $response = $this->save([json_decode(strtr($player, $ids), true)])->assertBadRequest();

        $this->assertContains($field, array_keys($response->json('error')));
        $this->assertSame(0, $this->fixture->players()->count());
    }

    public function test_a_player_is_noted_once(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 1), $this->line($this->rex, $this->ana, 1)])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['players' => ['Un jugador aparece más de una vez.']]]);
    }

    public function test_the_list_of_players_has_to_be_sent(): void
    {
        $this->putJson($this->matchUrl(), [])->assertBadRequest()->assertJsonStructure(['error' => ['players']]);
        $this->putJson($this->matchUrl(), ['players' => 'Ana'])->assertBadRequest()->assertJsonStructure(['error' => ['players']]);
    }

    // The result they go with

    public function test_a_score_cannot_be_corrected_to_less_than_its_players_scored(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 2), $this->line($this->halcones, $this->carla, 1)])->assertOk();

        $this->putJson($this->matchUrl(what: 'result'), ['home_score' => 1, 'away_score' => 1])
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Los jugadores de Team Rex tienen registrados más goles que ese marcador. Corrige primero quién anotó.']);
        $this->putJson($this->matchUrl(what: 'result'), ['home_score' => 2, 'away_score' => 0])
            ->assertConflict()
            ->assertJsonPath('message', 'Los jugadores de Halcones tienen registrados más goles que ese marcador. Corrige primero quién anotó.');
        $this->assertSame([3, 1], [$this->fixture->fresh()->home_score, $this->fixture->fresh()->away_score]);

        $this->putJson($this->matchUrl(what: 'result'), ['home_score' => 2, 'away_score' => 4])->assertOk();
        $this->assertSame(2, $this->fixture->players()->count());
    }

    public function test_taking_a_result_back_takes_what_was_noted_with_it(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 2, 1)])->assertOk();

        $this->deleteJson($this->matchUrl(what: 'result'))->assertOk();

        $this->assertSame(0, $this->fixture->players()->count());
    }

    public function test_a_match_that_turns_out_not_to_have_been_played_has_nothing_noted(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 3), $this->line($this->halcones, $this->carla, 0, 2)])->assertOk();

        // Team Rex didn't show up after all: it loses 0–3, whatever Ana scored.
        $this->putJson($this->matchUrl(what: 'result'), ['no_show_team_id' => $this->rex->id])->assertOk();

        $this->assertSame(0, $this->fixture->players()->count());
    }

    // The tournament's lists

    public function test_a_tournament_lists_its_scorers_and_the_players_shown_a_card(): void
    {
        $dana = User::factory()->create(['name' => 'Dana']);
        $this->halcones->members()->create(['user_id' => $dana->id]);
        $second = $this->match($this->halcones, $this->rex, 2, 2);
        // The playoffs count too.
        $final = $this->match($this->rex, $this->halcones, 1, 0, ['round' => 2, 'stage' => Stage::Final, 'bracket_position' => 1]);

        $this->save([$this->line($this->rex, $this->ana, 2, 1), $this->line($this->rex, $this->beto, 1), $this->line($this->halcones, $this->carla, 1, 2)])->assertOk();
        $this->save([$this->line($this->rex, $this->beto, 2, 1, true), $this->line($this->halcones, $dana, 2, 1)], $second)->assertOk();
        $this->save([$this->line($this->rex, $this->ana, 1, 1)], $final)->assertOk();

        $player = fn (User $user): array => ['id' => $user->id, 'name' => $user->name, 'first_name' => null, 'last_name' => null];
        $rex = ['id' => $this->rex->id, 'team_name' => 'Team Rex'];
        $halcones = ['id' => $this->halcones->id, 'team_name' => 'Halcones'];

        $this->getJson($this->url())->assertOk()->assertExactJson(['success' => true, 'data' => [
            // Ana and Beto share the first place, and Dana comes third.
            'scorers' => [
                ['position' => 1, 'player' => $player($this->ana), 'team' => $rex, 'scores' => 3],
                ['position' => 1, 'player' => $player($this->beto), 'team' => $rex, 'scores' => 3],
                ['position' => 3, 'player' => $player($dana), 'team' => $halcones, 'scores' => 2],
                ['position' => 4, 'player' => $player($this->carla), 'team' => $halcones, 'scores' => 1],
            ],
            // By red cards, then by yellow ones, then by name.
            'cards' => [
                ['player' => $player($this->beto), 'team' => $rex, 'yellow_cards' => 1, 'red_cards' => 1],
                ['player' => $player($this->ana), 'team' => $rex, 'yellow_cards' => 2, 'red_cards' => 0],
                ['player' => $player($this->carla), 'team' => $halcones, 'yellow_cards' => 2, 'red_cards' => 0],
                ['player' => $player($dana), 'team' => $halcones, 'yellow_cards' => 1, 'red_cards' => 0],
            ],
            // Nobody has a match left to miss.
            'suspended' => [],
        ]]);
    }

    public function test_the_lists_are_empty_until_someone_notes_something(): void
    {
        Sanctum::actingAs($this->carla);

        $this->getJson($this->url())->assertOk()->assertExactJson(['success' => true, 'data' => ['scorers' => [], 'cards' => [], 'suspended' => []]]);
    }

    public function test_a_player_counts_apart_for_each_team_and_tournament(): void
    {
        // Ana also plays for Halcones, and scores against her other team.
        $this->halcones->members()->create(['user_id' => $this->ana->id]);
        $second = $this->match($this->halcones, $this->rex, 2, 0);
        $this->save([$this->line($this->rex, $this->ana, 1)])->assertOk();
        $this->save([$this->line($this->halcones, $this->ana, 2)], $second)->assertOk();

        $elsewhere = Tournament::factory()->for($this->tournament->league)->create();
        $elsewhere->fixtures()->create(['round' => 1, 'home_team_id' => $this->rex->id, 'away_team_id' => $this->halcones->id, 'match_date' => '2027-06-01', 'home_score' => 5, 'away_score' => 0])
            ->players()->create(['team_id' => $this->rex->id, 'user_id' => $this->ana->id, 'scores' => 5]);

        $scorers = $this->getJson($this->url())->assertOk()->json('data.scorers');

        $this->assertSame([['Halcones', 2], ['Team Rex', 1]], array_map(fn (array $row): array => [$row['team']['team_name'], $row['scores']], $scorers));
    }

    public function test_a_deleted_team_keeps_its_players_in_the_lists(): void
    {
        $this->save([$this->line($this->rex, $this->ana, 1, 1)])->assertOk();
        $this->rex->delete();

        $stats = $this->getJson($this->url())->assertOk()->json('data');

        $this->assertSame(['Team Rex', 'Team Rex'], [$stats['scorers'][0]['team']['team_name'], $stats['cards'][0]['team']['team_name']]);
        $this->assertSame(['Team Rex' => ['Ana 1/1/0', 'Beto 0/0/0'], 'Halcones' => ['Carla 0/0/0']], $this->sheet($this->getJson($this->matchUrl())));
    }

    // Who may

    public function test_only_the_responsible_user_notes_them(): void
    {
        Sanctum::actingAs($this->ana);

        $this->save([$this->line($this->rex, $this->ana, 3)])
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede registrar los goleadores de sus torneos.']);
        $this->assertSame(0, $this->fixture->players()->count());
    }

    public function test_a_match_or_tournament_that_is_gone_has_none(): void
    {
        $elsewhere = Tournament::factory()->for($this->tournament->league)->create()
            ->fixtures()->create(['round' => 1, 'home_team_id' => $this->rex->id, 'away_team_id' => $this->halcones->id, 'match_date' => '2027-06-01']);
        $missing = ['success' => false, 'message' => 'Partido no encontrado.'];

        $this->getJson($this->matchUrl($elsewhere))->assertNotFound()->assertExactJson($missing);
        $this->save([], $elsewhere)->assertNotFound()->assertExactJson($missing);
        $this->getJson($this->url('/fixtures/999999/stats'))->assertNotFound()->assertExactJson($missing);

        $this->tournament->league->delete();
        $gone = ['success' => false, 'message' => 'Torneo no encontrado.'];

        $this->getJson($this->url())->assertNotFound()->assertExactJson($gone);
        $this->getJson($this->matchUrl())->assertNotFound()->assertExactJson($gone);
        $this->save([])->assertNotFound()->assertExactJson($gone);
    }

    public function test_a_visitor_must_sign_in(): void
    {
        $this->app['auth']->forgetGuards();

        $this->getJson($this->url())->assertUnauthorized();
        $this->getJson($this->matchUrl())->assertUnauthorized();
        $this->putJson($this->matchUrl(), ['players' => []])->assertUnauthorized();
    }

    // American football

    public function test_american_football_notes_points_and_has_no_cards(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $this->fixture->update(['home_score' => 21, 'away_score' => 14]);

        $this->save([$this->line($this->rex, $this->ana, 22)])
            ->assertBadRequest()
            ->assertJsonPath('error.players.0', 'Team Rex anotó 21 en el partido: sus jugadores no pueden sumar más puntos.');

        // The cards sent don't count.
        $response = $this->save([$this->line($this->rex, $this->ana, 14, 1, true), $this->line($this->rex, $this->beto, 0, 2), $this->line($this->halcones, $this->carla, 6)])->assertOk();
        $this->assertSame(['Team Rex' => ['Ana 14/0/0', 'Beto 0/0/0'], 'Halcones' => ['Carla 6/0/0']], $this->sheet($response));
        $this->assertSame([], $this->getJson($this->url())->json('data.cards'));

        $this->putJson($this->matchUrl(what: 'result'), ['home_score' => 7, 'away_score' => 14])
            ->assertConflict()
            ->assertJsonPath('message', 'Los jugadores de Team Rex tienen registrados más puntos que ese marcador. Corrige primero quién anotó.');

        Sanctum::actingAs($this->ana);
        $this->save([])
            ->assertForbidden()
            ->assertJsonPath('message', 'Solo el responsable de la liga puede registrar los anotadores de sus torneos.');
    }
}
