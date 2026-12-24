<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ResultsTest extends TestCase
{
    use RefreshDatabase;

    private Tournament $tournament;

    private User $responsible;

    private Team $rex;

    private Team $halcones;

    private Team $aguilas;

    /** Team Rex, at home, vs. Halcones. */
    private Fixture $fixture;

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);
        [$this->rex, $this->halcones, $this->aguilas] = Team::factory()
            ->count(3)
            ->sequence(['team_name' => 'Team Rex'], ['team_name' => 'Halcones'], ['team_name' => 'Águilas'])
            ->create()
            ->all();

        foreach ([$this->rex, $this->halcones, $this->aguilas] as $team) {
            $this->tournament->teamEntries()->create(['team_id' => $team->id]);
        }

        // Not drawn, so the tests know who plays whom.
        $this->fixture = $this->match(1, $this->rex, $this->halcones);
        $this->match(2, $this->halcones, $this->aguilas);
        $this->match(3, $this->aguilas, $this->rex);

        Sanctum::actingAs($this->responsible);
    }

    private function match(int $round, Team $home, Team $away): Fixture
    {
        return $this->tournament->fixtures()->create([
            'round' => $round,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => '2027-01-16',
        ]);
    }

    private function url(string $rest): string
    {
        return "/api/v1/tournaments/{$this->tournament->id}{$rest}";
    }

    private function resultUrl(?Fixture $fixture = null): string
    {
        return $this->url('/fixtures/'.($fixture ?? $this->fixture)->id.'/result');
    }

    /**
     * @return array{0: int|null, 1: int|null, 2: int|null}
     */
    private function shownResult(): array
    {
        $listed = collect($this->getJson($this->url('/fixtures'))->json('data'))->firstWhere('id', $this->fixture->id);

        return [$listed['home_score'], $listed['away_score'], $listed['no_show_team_id']];
    }

    // Recording

    public function test_the_responsible_user_records_a_score_and_corrects_it(): void
    {
        $this->putJson($this->resultUrl(), ['home_score' => 2, 'away_score' => 0])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Resultado guardado correctamente.']);
        $this->assertSame([2, 0, null], $this->shownResult());

        $this->putJson($this->resultUrl(), ['home_score' => 0, 'away_score' => 0])->assertOk();
        $this->assertSame([0, 0, null], $this->shownResult());

        $this->assertSame(1, $this->tournament->fixtures()->withResult()->count());
    }

    public function test_a_team_that_does_not_show_up_loses_three_to_none(): void
    {
        // The scores don't count then.
        $this->putJson($this->resultUrl(), ['no_show_team_id' => $this->rex->id, 'home_score' => 9, 'away_score' => 9])->assertOk();
        $this->assertSame([0, 3, $this->rex->id], $this->shownResult());

        $this->putJson($this->resultUrl(), ['no_show_team_id' => $this->halcones->id])->assertOk();
        $this->assertSame([3, 0, $this->halcones->id], $this->shownResult());

        // It was played after all.
        $this->putJson($this->resultUrl(), ['home_score' => 1, 'away_score' => 2, 'no_show_team_id' => null])->assertOk();
        $this->assertSame([1, 2, null], $this->shownResult());
    }

    /**
     * @return array<string, array{0: array<string, mixed>, 1: string, 2: string}>
     */
    public static function badResultProvider(): array
    {
        return [
            'no score' => [[], 'home_score', 'El campo goles del local es obligatorio.'],
            'half a score' => [['home_score' => 1], 'away_score', 'El campo goles del visitante es obligatorio.'],
            'a negative score' => [['home_score' => -1, 'away_score' => 0], 'home_score', 'El campo goles del local debe estar entre 0 y 99.'],
            'too many goals' => [['home_score' => 0, 'away_score' => 100], 'away_score', 'El campo goles del visitante debe estar entre 0 y 99.'],
            'not a number' => [['home_score' => 'dos', 'away_score' => 0], 'home_score', 'El campo goles del local debe ser un número entero.'],
            'a team that does not play it' => [['no_show_team_id' => 999], 'no_show_team_id', 'Ese equipo no juega este partido.'],
        ];
    }

    /**
     * @param  array<string, mixed>  $result
     */
    #[DataProvider('badResultProvider')]
    public function test_a_result_must_be_valid(array $result, string $field, string $message): void
    {
        $this->putJson($this->resultUrl(), $result)->assertBadRequest()->assertJsonPath("error.{$field}.0", $message);

        $this->assertSame([null, null, null], $this->shownResult());
    }

    public function test_moving_a_match_keeps_its_result(): void
    {
        $this->putJson($this->resultUrl(), ['home_score' => 2, 'away_score' => 1])->assertOk();

        $this->putJson($this->url("/fixtures/{$this->fixture->id}"), ['match_date' => '2027-01-17'])->assertOk();

        $this->assertSame([2, 1, null], $this->shownResult());
    }

    // Taking it back

    public function test_a_result_can_be_taken_back(): void
    {
        $this->putJson($this->resultUrl(), ['no_show_team_id' => $this->rex->id])->assertOk();

        // The second time there is nothing left to take back.
        foreach ([1, 2] as $_) {
            $this->deleteJson($this->resultUrl())
                ->assertOk()
                ->assertExactJson(['success' => true, 'message' => 'Resultado quitado correctamente.']);
        }

        $this->assertSame([null, null, null], $this->shownResult());
    }

    // The schedule stays while it has results

    public function test_a_schedule_with_results_cannot_be_deleted(): void
    {
        // Even a goalless draw is a result.
        $this->putJson($this->resultUrl(), ['home_score' => 0, 'away_score' => 0])->assertOk();

        $this->deleteJson($this->url('/fixtures'))
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Ya hay resultados registrados. Quítalos para poder eliminar los partidos.']);
        $this->assertDatabaseCount('fixtures', 3);

        $this->deleteJson($this->resultUrl())->assertOk();
        $this->deleteJson($this->url('/fixtures'))->assertOk();
        $this->assertDatabaseCount('fixtures', 0);
    }

    // Standings

    public function test_anyone_signed_in_sees_the_standings(): void
    {
        $this->putJson($this->resultUrl(), ['home_score' => 2, 'away_score' => 1])->assertOk();
        $this->fixture->replicate()->fill([
            'tournament_id' => Tournament::factory()->create()->id, 'home_score' => 0, 'away_score' => 5,
        ])->save();
        Sanctum::actingAs(User::factory()->create());

        $this->getJson($this->url('/standings'))->assertOk()->assertExactJson(['success' => true, 'data' => [
            $this->row(1, $this->rex, [1, 1, 0, 0, 2, 1, 1, 3]),
            $this->row(2, $this->aguilas, [0, 0, 0, 0, 0, 0, 0, 0]),
            $this->row(3, $this->halcones, [1, 0, 0, 1, 1, 2, -1, 0]),
        ]]);
    }

    /**
     * @param  list<int>  $numbers
     * @return array<string, mixed>
     */
    private function row(int $position, Team $team, array $numbers): array
    {
        return [
            'position' => $position,
            'team' => ['id' => $team->id, 'team_name' => $team->team_name],
            ...array_combine(
                ['played', 'won', 'drawn', 'lost', 'score_for', 'score_against', 'score_difference', 'points'],
                $numbers,
            ),
            'group_number' => null,
        ];
    }

    public function test_a_no_show_counts_like_any_three_to_none(): void
    {
        $this->putJson($this->resultUrl(), ['no_show_team_id' => $this->rex->id])->assertOk();

        $this->getJson($this->url('/standings'))
            ->assertJsonPath('data.0', $this->row(1, $this->halcones, [1, 1, 0, 0, 3, 0, 3, 3]))
            ->assertJsonPath('data.2', $this->row(3, $this->rex, [1, 0, 0, 1, 0, 3, -3, 0]));
    }

    public function test_level_teams_share_their_position_and_go_by_name(): void
    {
        $standings = $this->getJson($this->url('/standings'))->assertOk()->json('data');

        $this->assertSame([1, 1, 1], array_column($standings, 'position'));
        $this->assertSame(['Águilas', 'Halcones', 'Team Rex'], array_column(array_column($standings, 'team'), 'team_name'));
    }

    public function test_a_team_deleted_later_stays_in_the_standings(): void
    {
        $this->putJson($this->resultUrl(), ['home_score' => 2, 'away_score' => 1])->assertOk();
        $this->rex->delete();

        $this->getJson($this->url('/standings'))
            ->assertOk()
            ->assertJsonCount(3, 'data')
            ->assertJsonPath('data.0.team.team_name', 'Team Rex');
    }

    public function test_without_a_schedule_the_standings_are_empty(): void
    {
        $this->deleteJson($this->url('/fixtures'))->assertOk();

        $this->getJson($this->url('/standings'))->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    // Who may, and which matches

    public function test_nobody_else_records_or_takes_back_a_result(): void
    {
        $this->putJson($this->resultUrl(), ['home_score' => 2, 'away_score' => 1])->assertOk();
        // Not even a captain who played it.
        Sanctum::actingAs($this->rex->captain);

        foreach ([$this->putJson($this->resultUrl(), []), $this->deleteJson($this->resultUrl())] as $response) {
            $response->assertForbidden()->assertExactJson([
                'success' => false,
                'message' => 'Solo el responsable de la liga puede registrar los resultados de sus torneos.',
            ]);
        }

        $this->assertSame([2, 1, null], $this->shownResult());
    }

    public function test_only_this_tournaments_matches_take_results_through_it(): void
    {
        $other = Tournament::factory()->for($this->tournament->league)->create();

        foreach (["/api/v1/tournaments/{$other->id}/fixtures/{$this->fixture->id}/result", $this->url('/fixtures/999/result')] as $url) {
            foreach ([$this->putJson($url, ['home_score' => 1, 'away_score' => 0]), $this->deleteJson($url)] as $response) {
                $response->assertNotFound()->assertExactJson(['success' => false, 'message' => 'Partido no encontrado.']);
            }
        }
    }

    #[DataProvider('goneProvider')]
    public function test_a_tournament_that_is_gone_returns_404(string $case): void
    {
        'deleted' === $case ? $this->tournament->delete() : $this->tournament->league->delete();

        foreach ([
            $this->putJson($this->resultUrl(), ['home_score' => 1, 'away_score' => 0]),
            $this->deleteJson($this->resultUrl()),
            $this->getJson($this->url('/standings')),
        ] as $response) {
            $response->assertNotFound()->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
        }
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function goneProvider(): array
    {
        return ['deleted' => ['deleted'], 'in a deleted league' => ['league deleted']];
    }

    public function test_visitors_are_turned_away(): void
    {
        $this->app['auth']->forgetGuards();

        $this->putJson($this->resultUrl(), ['home_score' => 1, 'away_score' => 0])->assertUnauthorized();
        $this->deleteJson($this->resultUrl())->assertUnauthorized();
        $this->getJson($this->url('/standings'))->assertUnauthorized();
    }

    // American football

    public function test_american_football_has_its_own_score_for_a_team_that_does_not_show_up(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);

        $this->putJson($this->resultUrl(), ['no_show_team_id' => $this->rex->id])->assertOk();
        $this->assertSame([0, 1, $this->rex->id], $this->shownResult());

        $this->putJson($this->resultUrl(), ['no_show_team_id' => $this->halcones->id])->assertOk();
        $this->assertSame([1, 0, $this->halcones->id], $this->shownResult());
    }

    public function test_american_football_scores_are_points(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);

        $this->putJson($this->resultUrl(), ['home_score' => 100])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => [
                'home_score' => ['El campo puntos del local debe estar entre 0 y 99.'],
                'away_score' => ['El campo puntos del visitante es obligatorio.'],
            ]]);
    }

    public function test_american_football_counts_two_points_a_win_and_one_a_draw(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $this->putJson($this->resultUrl(), ['home_score' => 21, 'away_score' => 14])->assertOk();
        $this->putJson($this->resultUrl($this->tournament->fixtures()->where('round', 2)->first()), ['home_score' => 7, 'away_score' => 7])->assertOk();

        $table = collect($this->getJson($this->url('/standings'))->assertOk()->json('data'))->keyBy('team.team_name');

        $this->assertSame([2, 1, 1], [$table['Team Rex']['points'], $table['Halcones']['points'], $table['Águilas']['points']]);
        $this->assertSame([21, 14, 7], [$table['Team Rex']['score_for'], $table['Team Rex']['score_against'], $table['Team Rex']['score_difference']]);
    }
}
