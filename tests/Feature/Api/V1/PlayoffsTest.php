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
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PlayoffsTest extends TestCase
{
    use RefreshDatabase;

    private Tournament $tournament;

    private User $responsible;

    /** @var list<Team> from first to last in the standings */
    private array $teams;

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);

        Sanctum::actingAs($this->responsible);
    }

    /**
     * Puts this many teams in, "Equipo 1" first in the standings, and plays
     * every regular match. The last one is on 2027-02-20.
     */
    private function playRegularRounds(int $teams): void
    {
        $this->teams = Team::factory()
            ->count($teams)
            ->sequence(fn ($sequence): array => ['team_name' => 'Equipo '.($sequence->index + 1)])
            ->create()
            ->all();

        foreach ($this->teams as $index => $home) {
            $this->tournament->teamEntries()->create(['team_id' => $home->id]);

            foreach (array_slice($this->teams, $index + 1) as $away) {
                $this->regularMatch($home, $away, 1, 0);
            }
        }
    }

    private function regularMatch(Team $home, Team $away, ?int $homeScore, ?int $awayScore): Fixture
    {
        return $this->tournament->fixtures()->create([
            'round' => 5,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => '2027-02-20',
            'home_score' => $homeScore,
            'away_score' => $awayScore,
        ]);
    }

    private function url(string $rest = '/playoffs'): string
    {
        return "/api/v1/tournaments/{$this->tournament->id}{$rest}";
    }

    private function createPlayoffs(int $teams): TestResponse
    {
        return $this->postJson($this->url(), ['teams' => $teams]);
    }

    private function match(int $stage, int $position): ?Fixture
    {
        return $this->tournament->fixtures()->where('stage', $stage)->where('bracket_position', $position)->first();
    }

    private function resultUrl(int $stage, int $position): string
    {
        return $this->url('/fixtures/'.$this->match($stage, $position)->id.'/result');
    }

    private function record(int $stage, int $position, int $home, int $away): TestResponse
    {
        return $this->putJson($this->resultUrl($stage, $position), ['home_score' => $home, 'away_score' => $away]);
    }

    /**
     * The matches of a stage, e.g. "Equipo 1 - Equipo 4".
     *
     * @return list<string>
     */
    private function pairs(int $stage): array
    {
        return $this->tournament->fixtures()
            ->with(['homeTeam', 'awayTeam'])
            ->where('stage', $stage)
            ->orderBy('bracket_position')
            ->get()
            ->map(fn (Fixture $fixture): string => "{$fixture->homeTeam->team_name} - {$fixture->awayTeam->team_name}")
            ->all();
    }

    // Creating

    public function test_the_first_teams_go_on_and_the_best_plays_the_worst(): void
    {
        $this->playRegularRounds(6);

        $response = $this->createPlayoffs(4)->assertOk()->assertJson(['success' => true, 'message' => 'Liguilla creada correctamente.']);

        // With the regular ones, as the schedule is listed.
        $response->assertJsonCount(15 + 2, 'data');
        $this->assertSame($this->getJson($this->url('/fixtures'))->json('data'), $response->json('data'));
        $this->assertSame(['Equipo 1 - Equipo 4', 'Equipo 2 - Equipo 3'], $this->pairs(4));

        // In the round after the last one, a week later.
        $first = collect($response->json('data'))->firstWhere('stage', 4);
        $this->assertSame([6, 1, '2027-02-27', null], [$first['round'], $first['bracket_position'], $first['match_date'], $first['match_time']]);
    }

    /**
     * @return array<string, array{0: int, 1: int, 2: list<string>}>
     */
    public static function sizeProvider(): array
    {
        return [
            'a final' => [2, 5, ['Equipo 1 - Equipo 2']],
            'quarterfinals' => [8, 3, ['Equipo 1 - Equipo 8', 'Equipo 4 - Equipo 5', 'Equipo 2 - Equipo 7', 'Equipo 3 - Equipo 6']],
        ];
    }

    /**
     * @param  list<string>  $pairs
     */
    #[DataProvider('sizeProvider')]
    public function test_they_start_at_the_stage_for_that_many_teams(int $teams, int $stage, array $pairs): void
    {
        $this->playRegularRounds(8);

        $this->createPlayoffs($teams)->assertOk();

        $this->assertSame($pairs, $this->pairs($stage));
        $this->assertSame(count($pairs), $this->tournament->fixtures()->playoffs()->count());
    }

    public function test_sixteen_teams_play_a_round_of_16(): void
    {
        $this->playRegularRounds(16);

        $this->createPlayoffs(16)->assertOk();

        $this->assertCount(8, $this->pairs(2));
        $this->assertSame('Equipo 1 - Equipo 16', $this->pairs(2)[0]);
    }

    public function test_existing_playoffs_stay_as_they_are(): void
    {
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();
        $ids = $this->tournament->fixtures()->pluck('id');

        $this->createPlayoffs(2)->assertOk()->assertJsonCount(6 + 2, 'data');

        $this->assertEquals($ids, $this->tournament->fixtures()->pluck('id'));
    }

    public function test_every_regular_match_needs_a_result_first(): void
    {
        $message = ['success' => false, 'message' => 'Todos los partidos de las jornadas deben tener resultado antes de crear la liguilla.'];

        // Without a schedule there is nothing to go by.
        $this->createPlayoffs(2)->assertConflict()->assertExactJson($message);

        $this->playRegularRounds(3);
        $this->tournament->fixtures()->first()->update(['home_score' => null, 'away_score' => null]);

        $this->createPlayoffs(2)->assertConflict()->assertExactJson($message);
        $this->assertFalse($this->tournament->fixtures()->playoffs()->exists());
    }

    public function test_there_must_be_enough_teams(): void
    {
        $this->playRegularRounds(6);

        $this->createPlayoffs(8)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El torneo no tiene suficientes equipos para esa liguilla.']);
        $this->assertFalse($this->tournament->fixtures()->playoffs()->exists());
    }

    public function test_a_deleted_team_leaves_its_place_to_the_next(): void
    {
        $this->playRegularRounds(5);
        $this->teams[1]->delete();

        $this->createPlayoffs(4)->assertOk();
        $this->assertSame(['Equipo 1 - Equipo 5', 'Equipo 3 - Equipo 4'], $this->pairs(4));
    }

    public function test_teams_that_share_a_position_are_drawn(): void
    {
        $this->playRegularRounds(6);
        $this->tournament->fixtures()->update(['home_score' => 0, 'away_score' => 0]);
        $seen = [];

        // All six are first. The same final ten times has a chance
        // of 1 in 30^9.
        for ($i = 0; $i < 10; $i++) {
            $this->createPlayoffs(2)->assertOk();
            $seen[] = $this->pairs(5)[0];
            $this->deleteJson($this->url())->assertOk();
        }

        $this->assertGreaterThan(1, count(array_unique($seen)));
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badSizeProvider(): array
    {
        return [
            'none' => [null, 'El campo número de equipos es obligatorio.'],
            'not a power of two' => [6, 'El valor del campo número de equipos no es válido.'],
            'too many' => [32, 'El valor del campo número de equipos no es válido.'],
        ];
    }

    #[DataProvider('badSizeProvider')]
    public function test_only_some_numbers_of_teams_are_possible(mixed $teams, string $message): void
    {
        $this->postJson($this->url(), ['teams' => $teams])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['teams' => [$message]]]);
    }

    // Going on

    public function test_winners_meet_in_the_next_stage_up_to_the_final(): void
    {
        $this->playRegularRounds(8);
        $this->createPlayoffs(8)->assertOk();

        // 1 and 5 win, 5 on the road.
        $this->record(3, 1, 2, 0)->assertOk()->assertJsonCount(4, 'data');
        $this->assertSame([], $this->pairs(4));
        $answer = $this->record(3, 2, 0, 1)->assertOk()->assertJsonCount(5, 'data');
        $this->assertSame(['Equipo 1 - Equipo 5'], $this->pairs(4));

        // The answer has the new match, as the schedule lists it.
        $listed = collect($this->getJson($this->url('/fixtures'))->json('data'))->where('stage', '>', 1)->values()->all();
        $this->assertSame($listed, $answer->json('data'));

        // 7 beats 2 and then plays 3, which did better, away.
        $this->record(3, 3, 0, 1)->assertOk();
        $this->record(3, 4, 1, 0)->assertOk();
        $this->assertSame(['Equipo 1 - Equipo 5', 'Equipo 3 - Equipo 7'], $this->pairs(4));

        $this->record(4, 2, 1, 0)->assertOk();
        $this->record(4, 1, 0, 1)->assertOk();
        // The better team is at home, whatever side it comes from.
        $this->assertSame(['Equipo 3 - Equipo 5'], $this->pairs(5));

        $this->record(5, 1, 3, 2)->assertOk()->assertJsonCount(7, 'data');
        $this->assertSame($this->teams[2]->id, $this->match(5, 1)->winnerId());
    }

    public function test_the_next_match_is_a_week_after_the_last_of_the_stage(): void
    {
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();
        $this->match(4, 1)->update(['match_date' => '2027-03-03']);

        $this->record(4, 1, 1, 0)->assertOk();
        $this->record(4, 2, 1, 0)->assertOk();

        $final = $this->match(5, 1);
        $this->assertSame([7, '2027-03-10'], [$final->round, $final->match_date->toDateString()]);
    }

    public function test_correcting_a_result_changes_who_goes_on(): void
    {
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();
        $this->record(4, 1, 1, 0)->assertOk();
        $this->record(4, 2, 1, 0)->assertOk();
        $final = $this->match(5, 1);
        $final->update(['match_date' => '2027-04-01', 'field_name' => 'Cancha 1']);

        $this->record(4, 1, 0, 1)->assertOk();

        // Equipo 2 is now the better one. The day and field were kept.
        $this->assertSame(['Equipo 2 - Equipo 4'], $this->pairs(5));
        $this->assertSame([$final->id, 'Cancha 1'], [$this->match(5, 1)->id, $this->match(5, 1)->field_name]);

        // Without a winner there is no final.
        $this->deleteJson($this->resultUrl(4, 2))
            ->assertOk()
            ->assertJson(['message' => 'Resultado quitado correctamente.'])
            ->assertJsonCount(2, 'data');
        $this->assertSame([], $this->pairs(5));
    }

    public function test_a_result_cannot_change_once_the_next_match_has_one(): void
    {
        $message = ['success' => false, 'message' => 'El siguiente partido de la liguilla ya tiene resultado. Quítalo para poder cambiar este.'];
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();
        $this->record(4, 1, 1, 0)->assertOk();
        $this->record(4, 2, 1, 0)->assertOk();
        $this->record(5, 1, 1, 0)->assertOk();

        $this->record(4, 1, 0, 1)->assertConflict()->assertExactJson($message);
        $this->deleteJson($this->resultUrl(4, 2))->assertConflict()->assertExactJson($message);
        $this->assertSame(['Equipo 1 - Equipo 2'], $this->pairs(5));

        $this->deleteJson($this->resultUrl(5, 1))->assertOk();
        $this->record(4, 1, 0, 1)->assertOk();
    }

    // Penalties

    public function test_a_draw_is_decided_on_penalties(): void
    {
        $this->playRegularRounds(2);
        $this->createPlayoffs(2)->assertOk();
        $url = $this->resultUrl(5, 1);
        $draw = ['home_score' => 1, 'away_score' => 1];
        $missing = 'En la liguilla no puede haber empate: escribe los penales.';

        $this->putJson($url, $draw)
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['home_penalties' => [$missing], 'away_penalties' => [$missing]]]);
        $this->putJson($url, [...$draw, 'home_penalties' => 4, 'away_penalties' => 4])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['away_penalties' => ['Los penales no pueden terminar en empate.']]]);
        $this->assertNull($this->match(5, 1)->winnerId());

        $this->putJson($url, [...$draw, 'home_penalties' => 3, 'away_penalties' => 4])
            ->assertOk()
            ->assertJsonPath('data.0.home_penalties', 3)
            ->assertJsonPath('data.0.away_penalties', 4);
        $this->assertSame($this->teams[1]->id, $this->match(5, 1)->winnerId());

        // They don't count for any other score, and go when it is corrected.
        $this->putJson($url, ['home_score' => 2, 'away_score' => 1, 'home_penalties' => 3, 'away_penalties' => 4])
            ->assertOk()
            ->assertJsonPath('data.0.home_penalties', null);
        $this->assertSame($this->teams[0]->id, $this->match(5, 1)->winnerId());
    }

    public function test_a_missing_score_does_not_ask_for_penalties(): void
    {
        $this->playRegularRounds(2);
        $this->createPlayoffs(2)->assertOk();

        $response = $this->putJson($this->resultUrl(5, 1), [])->assertBadRequest();

        $this->assertSame(['home_score', 'away_score'], array_keys($response->json('error')));
    }

    public function test_a_team_that_does_not_show_up_is_out(): void
    {
        $this->playRegularRounds(2);
        $this->createPlayoffs(2)->assertOk();

        $this->putJson($this->resultUrl(5, 1), ['no_show_team_id' => $this->teams[0]->id])->assertOk();

        $this->assertSame($this->teams[1]->id, $this->match(5, 1)->winnerId());
    }

    public function test_a_regular_match_can_still_end_in_a_draw(): void
    {
        $this->playRegularRounds(2);
        $fixture = $this->tournament->fixtures()->first();

        $this->putJson($this->url("/fixtures/{$fixture->id}/result"), ['home_score' => 1, 'away_score' => 1])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Resultado guardado correctamente.']);
        $this->assertNull($fixture->fresh()->winnerId());
    }

    // What the rest of the tournament makes of them

    public function test_playoff_results_do_not_change_the_standings(): void
    {
        $this->playRegularRounds(4);
        $before = $this->getJson($this->url('/standings'))->json('data');

        $this->createPlayoffs(4)->assertOk();
        $this->record(4, 1, 0, 9)->assertOk();

        $this->assertSame($before, $this->getJson($this->url('/standings'))->json('data'));
    }

    public function test_regular_results_cannot_change_while_there_are_playoffs(): void
    {
        $message = ['success' => false, 'message' => 'El torneo ya tiene liguilla. Elimínala para poder cambiar los resultados de las jornadas.'];
        $this->playRegularRounds(2);
        $url = $this->url('/fixtures/'.$this->tournament->fixtures()->first()->id.'/result');
        $this->createPlayoffs(2)->assertOk();

        $this->putJson($url, ['home_score' => 0, 'away_score' => 5])->assertConflict()->assertExactJson($message);
        $this->deleteJson($url)->assertConflict()->assertExactJson($message);

        $this->deleteJson($this->url())->assertOk();
        $this->putJson($url, ['home_score' => 0, 'away_score' => 5])->assertOk();
    }

    public function test_a_playoff_match_can_be_moved(): void
    {
        $this->playRegularRounds(2);
        $this->createPlayoffs(2)->assertOk();
        $final = $this->match(5, 1);

        $this->putJson($this->url("/fixtures/{$final->id}"), ['match_date' => '2027-03-06', 'match_time' => '20:00', 'field_name' => 'Estadio'])->assertOk();

        $this->assertSame(['2027-03-06', '20:00'], [$final->fresh()->match_date->toDateString(), $final->fresh()->match_time]);
    }

    // Deleting

    public function test_playoffs_without_results_can_be_deleted(): void
    {
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();

        // Again, as when the first answer got lost.
        for ($i = 0; $i < 2; $i++) {
            $this->deleteJson($this->url())
                ->assertOk()
                ->assertExactJson(['success' => true, 'message' => 'Liguilla eliminada correctamente.']);
        }

        $this->assertSame(6, $this->tournament->fixtures()->count());
        $this->createPlayoffs(2)->assertOk();
    }

    public function test_playoffs_with_results_stay(): void
    {
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();
        $this->record(4, 1, 1, 0)->assertOk();

        $this->deleteJson($this->url())
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'La liguilla ya tiene resultados. Quítalos para poder eliminarla.']);
        $this->assertCount(2, $this->pairs(4));
    }

    // Who may

    public function test_only_the_responsible_user_makes_and_deletes_them(): void
    {
        $this->playRegularRounds(2);
        Sanctum::actingAs(User::factory()->create());

        $this->createPlayoffs(2)
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede crear la liguilla de sus torneos.']);
        $this->deleteJson($this->url())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede eliminar la liguilla de sus torneos.']);
        $this->assertFalse($this->tournament->fixtures()->playoffs()->exists());
    }

    public function test_a_tournament_that_is_gone_has_no_playoffs(): void
    {
        $this->tournament->delete();

        $this->createPlayoffs(2)->assertNotFound()->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
        $this->deleteJson($this->url())->assertNotFound()->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    public function test_a_visitor_must_sign_in(): void
    {
        $this->app['auth']->forgetGuards();

        $this->createPlayoffs(2)->assertUnauthorized();
        $this->deleteJson($this->url())->assertUnauthorized();
    }

    // American football

    public function test_american_football_calls_them_its_postseason(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);

        $this->createPlayoffs(2)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Todos los partidos de las jornadas deben tener resultado antes de crear la postemporada.']);

        $this->playRegularRounds(3);
        $this->createPlayoffs(4)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El torneo no tiene suficientes equipos para esa postemporada.']);
        $this->createPlayoffs(2)->assertOk()->assertJson(['message' => 'Postemporada creada correctamente.']);

        $regular = $this->url('/fixtures/'.$this->tournament->fixtures()->first()->id.'/result');
        $this->deleteJson($regular)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El torneo ya tiene postemporada. Elimínala para poder cambiar los resultados de las jornadas.']);

        $this->record(5, 1, 14, 7)->assertOk();
        $this->deleteJson($this->url())
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'La postemporada ya tiene resultados. Quítalos para poder eliminarla.']);
        $this->deleteJson($this->resultUrl(5, 1))->assertOk();
        $this->deleteJson($this->url())->assertOk()->assertExactJson(['success' => true, 'message' => 'Postemporada eliminada correctamente.']);

        Sanctum::actingAs(User::factory()->create());
        $this->createPlayoffs(2)
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede crear la postemporada de sus torneos.']);
        $this->deleteJson($this->url())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede eliminar la postemporada de sus torneos.']);
    }

    public function test_american_football_plays_until_someone_wins(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $this->playRegularRounds(4);
        $this->createPlayoffs(4)->assertOk();
        $url = $this->resultUrl(4, 1);

        // There are no penalties to settle it.
        foreach ([[], ['home_penalties' => 4, 'away_penalties' => 3]] as $penalties) {
            $this->putJson($url, ['home_score' => 14, 'away_score' => 14, ...$penalties])
                ->assertBadRequest()
                ->assertExactJson(['success' => false, 'error' => [
                    'away_score' => ['En la postemporada no puede haber empate: escribe el marcador con el tiempo extra.'],
                ]]);
        }

        $this->assertNull($this->match(4, 1)->home_score);

        $this->putJson($url, ['home_score' => 14, 'away_score' => 17, 'home_penalties' => 4, 'away_penalties' => 3])
            ->assertOk()
            ->assertJsonPath('data.0.home_penalties', null);
        $this->assertSame($this->teams[3]->id, $this->match(4, 1)->winnerId());

        // Nor a score for who didn't show up that could be level.
        $this->putJson($this->resultUrl(4, 2), ['no_show_team_id' => $this->teams[1]->id])->assertOk();
        $this->assertSame(['Equipo 3 - Equipo 4'], $this->pairs(5));

        $this->record(5, 1, 7, 7)
            ->assertBadRequest()
            ->assertJsonPath('error.away_score.0', 'En la postemporada no puede haber empate: escribe el marcador con el tiempo extra.');
        $this->deleteJson($this->resultUrl(4, 1))->assertOk();
        $this->record(4, 2, 3, 0)->assertOk();
        $this->record(4, 1, 0, 3)->assertOk();
        $this->record(5, 1, 0, 3)->assertOk();
        $this->record(4, 1, 3, 0)
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El siguiente partido de la postemporada ya tiene resultado. Quítalo para poder cambiar este.']);
    }

    public function test_a_regular_draw_is_fine_in_american_football(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $this->playRegularRounds(2);
        $fixture = $this->tournament->fixtures()->first();

        $this->putJson($this->url("/fixtures/{$fixture->id}/result"), ['home_score' => 7, 'away_score' => 7])->assertOk();
    }

    public function test_penalties_are_compared_as_numbers(): void
    {
        $this->playRegularRounds(2);
        $this->createPlayoffs(2)->assertOk();

        $this->putJson($this->resultUrl(5, 1), ['home_score' => 1, 'away_score' => 1, 'home_penalties' => '4', 'away_penalties' => 4])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['away_penalties' => ['Los penales no pueden terminar en empate.']]]);
        $this->assertNull($this->match(5, 1)->home_score);
    }
}
