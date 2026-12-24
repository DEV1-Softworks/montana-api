<?php

namespace Tests\Feature\Api\V1;

use App\Enums\TournamentFormat;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class FixturesTest extends TestCase
{
    use RefreshDatabase;

    private Tournament $tournament;

    private User $responsible;

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);
    }

    /**
     * Puts new teams in the tournament.
     *
     * @return list<Team>
     */
    private function putIn(int $count): array
    {
        $teams = Team::factory()->count($count)->create()->all();

        foreach ($teams as $team) {
            $this->tournament->teamEntries()->create(['team_id' => $team->id]);
        }

        return $teams;
    }

    private function url(string $rest = '/fixtures'): string
    {
        return "/api/v1/tournaments/{$this->tournament->id}{$rest}";
    }

    private function generate(): TestResponse
    {
        Sanctum::actingAs($this->responsible);

        return $this->postJson($this->url());
    }

    // Generating

    public function test_the_responsible_user_generates_one_round_a_week(): void
    {
        $this->putIn(4);

        $response = $this->generate()
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('message', 'Partidos creados correctamente.')
            ->assertJsonCount(6, 'data');

        $dates = collect($response->json('data'))->groupBy('round')->map->pluck('match_date')->map->all()->all();

        $this->assertSame([
            1 => ['2027-01-16', '2027-01-16'],
            2 => ['2027-01-23', '2027-01-23'],
            3 => ['2027-01-30', '2027-01-30'],
        ], $dates);
    }

    public function test_generating_answers_what_the_list_shows(): void
    {
        $this->putIn(3);

        $generated = $this->generate()->assertOk()->json('data');

        $this->getJson($this->url())->assertOk()->assertExactJson(['success' => true, 'data' => $generated]);
    }

    public function test_a_fixture_has_its_teams_by_name_and_no_time_field_or_result_yet(): void
    {
        $names = array_column($this->putIn(2), 'team_name', 'id');

        $fixture = $this->generate()->assertOk()->assertJsonCount(1, 'data')->json('data.0');

        $this->assertEqualsCanonicalizing(
            [
                'id', 'tournament_id', 'round', 'group_number', 'stage', 'bracket_position', 'leg', 'match_date', 'match_time', 'field_name', 'home_score',
                'away_score', 'home_penalties', 'away_penalties', 'no_show_team_id', 'home_team', 'away_team', 'has_stats',
                'moved_at', 'moved_from', 'postponed_at',
            ],
            array_keys($fixture),
        );
        $this->assertSame($this->tournament->id, $fixture['tournament_id']);
        $this->assertSame([1, null, 0], [$fixture['stage'], $fixture['bracket_position'], $fixture['leg']]);
        $this->assertNull($fixture['match_time']);
        $this->assertNull($fixture['field_name']);
        $this->assertNull($fixture['home_score']);
        $this->assertNull($fixture['away_score']);
        $this->assertNull($fixture['no_show_team_id']);
        $this->assertEqualsCanonicalizing(array_keys($names), [$fixture['home_team']['id'], $fixture['away_team']['id']]);

        foreach (['home_team', 'away_team'] as $side) {
            $this->assertSame(['id' => $fixture[$side]['id'], 'team_name' => $names[$fixture[$side]['id']]], $fixture[$side]);
        }
    }

    public function test_home_and_away_tournaments_play_every_pair_twice(): void
    {
        $this->tournament->update(['format' => TournamentFormat::DoubleRoundRobin]);
        $this->putIn(4);

        $fixtures = collect($this->generate()->assertOk()->assertJsonCount(12, 'data')->json('data'));

        $this->assertSame(6, $fixtures->max('round'));
        $this->assertCount(12, $fixtures->map(fn (array $fixture): string => $fixture['home_team']['id'].'-'.$fixture['away_team']['id'])->unique());
    }

    public function test_a_long_schedule_is_saved_whole(): void
    {
        $this->tournament->update(['format' => TournamentFormat::DoubleRoundRobin]);
        $this->putIn(24);

        // More than fits in one query.
        $this->generate()->assertOk()->assertJsonCount(552, 'data');
    }

    public function test_generating_again_keeps_the_schedule_as_it_is(): void
    {
        $this->putIn(4);
        $this->generate()->assertOk();
        Fixture::query()->first()->update(['match_time' => '18:30']);
        $before = $this->getJson($this->url())->json('data');

        $this->generate()->assertOk()->assertJsonPath('data', $before);

        $this->assertDatabaseCount('fixtures', 6);
    }

    public function test_a_retried_request_gets_the_same_answer(): void
    {
        $this->putIn(4);
        Sanctum::actingAs($this->responsible);

        $first = $this->postJson($this->url(), [], ['Idempotency-Key' => 'generate-1'])->assertOk();
        $retry = $this->postJson($this->url(), [], ['Idempotency-Key' => 'generate-1'])->assertOk();

        $retry->assertHeader('Idempotent-Replayed', 'true');
        $this->assertSame($first->json(), $retry->json());
    }

    public function test_deleted_teams_are_left_out(): void
    {
        $teams = $this->putIn(3);
        $teams[0]->delete();

        $fixture = $this->generate()->assertOk()->assertJsonCount(1, 'data')->json('data.0');

        $this->assertEqualsCanonicalizing(
            [$teams[1]->id, $teams[2]->id],
            [$fixture['home_team']['id'], $fixture['away_team']['id']],
        );
    }

    public function test_it_takes_two_teams(): void
    {
        $teams = $this->putIn(2);
        $teams[0]->delete();

        $this->generate()
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El torneo necesita al menos dos equipos para crear los partidos.']);

        $this->assertDatabaseCount('fixtures', 0);
    }

    #[DataProvider('missingProvider')]
    public function test_it_takes_a_start_date_and_a_format(string $missing): void
    {
        $this->putIn(2);
        $this->tournament->update([$missing => null]);

        $this->generate()
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Elige la fecha de inicio y el formato del torneo antes de crear los partidos.']);

        $this->assertDatabaseCount('fixtures', 0);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function missingProvider(): array
    {
        return ['no start date' => ['start_date'], 'no format' => ['format']];
    }

    public function test_the_database_refuses_the_same_match_twice(): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();

        $this->expectException(UniqueConstraintViolationException::class);

        Fixture::query()->first()->replicate()->save();
    }

    // Listing

    public function test_anyone_signed_in_sees_the_schedule(): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();
        // Another tournament's fixtures stay out.
        $other = Tournament::factory()->create();
        Fixture::query()->first()->replicate()->fill(['tournament_id' => $other->id])->save();
        Sanctum::actingAs(User::factory()->create());

        $this->getJson($this->url())->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_a_tournament_starts_without_fixtures(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->getJson($this->url())->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_a_rounds_matches_come_in_the_order_they_are_played(): void
    {
        $this->putIn(8);
        $this->generate()->assertOk();
        $round = $this->tournament->fixtures()->where('round', 1)->orderBy('id')->get();
        $round[1]->update(['match_time' => '18:30']);
        $round[2]->update(['match_time' => '09:00']);
        // Moved a day earlier: played first, though its time is unknown.
        $round[3]->update(['match_date' => '2027-01-15']);

        $listed = array_slice(array_column($this->getJson($this->url())->json('data'), 'id'), 0, 4);

        $this->assertSame([$round[3]->id, $round[2]->id, $round[1]->id, $round[0]->id], $listed);
    }

    public function test_a_team_deleted_later_keeps_its_matches(): void
    {
        $teams = $this->putIn(2);
        $this->generate()->assertOk();
        $teams[0]->delete();

        $fixture = $this->getJson($this->url())->assertOk()->assertJsonCount(1, 'data')->json('data.0');

        $this->assertContains($teams[0]->team_name, [$fixture['home_team']['team_name'], $fixture['away_team']['team_name']]);
    }

    // Changing a match

    public function test_the_responsible_user_sets_a_matchs_day_time_and_field(): void
    {
        $this->putIn(3);
        $this->generate()->assertOk();
        [$fixture, $untouched] = $this->tournament->fixtures()->orderBy('id')->get()->all();

        $this->putJson($this->url("/fixtures/{$fixture->id}"), [
            'match_date' => '2027-01-17',
            'match_time' => '18:30',
            'field_name' => 'Cancha 2',
            // Not up to the request.
            'round' => 9,
            'home_team_id' => 999,
        ])
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Partido actualizado correctamente.'])
            ->assertJsonPath('data.id', $fixture->id);

        $changed = collect($this->getJson($this->url())->json('data'))->firstWhere('id', $fixture->id);
        $this->assertSame(['2027-01-17', '18:30', 'Cancha 2', 1], [
            $changed['match_date'], $changed['match_time'], $changed['field_name'], $changed['round'],
        ]);
        $this->assertSame($fixture->home_team_id, $changed['home_team']['id']);
        $this->assertNull($untouched->refresh()->match_time);
    }

    public function test_the_time_and_field_can_be_cleared(): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();
        $fixture = $this->tournament->fixtures()->sole();
        $fixture->update(['match_time' => '18:30', 'field_name' => 'Cancha 2']);

        $this->putJson($this->url("/fixtures/{$fixture->id}"), ['match_date' => '2027-01-16', 'match_time' => null])->assertOk();

        $fixture->refresh();
        $this->assertNull($fixture->match_time);
        $this->assertNull($fixture->field_name);
    }

    /**
     * @return array<string, array{0: string, 1: mixed, 2: string}>
     */
    public static function badFieldProvider(): array
    {
        return [
            'no day' => ['match_date', null, 'El campo día es obligatorio.'],
            'a day that does not exist' => ['match_date', '2027-02-30', 'El campo día debe tener el formato Y-m-d.'],
            'a time that does not exist' => ['match_time', '25:00', 'El campo hora debe tener el formato H:i.'],
            'a time written another way' => ['match_time', '6:30 pm', 'El campo hora debe tener el formato H:i.'],
            'a long field name' => ['field_name', str_repeat('a', 256), 'El campo cancha no debe tener más de 255 caracteres.'],
        ];
    }

    #[DataProvider('badFieldProvider')]
    public function test_a_matchs_day_time_and_field_must_be_valid(string $field, mixed $value, string $message): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();
        $fixture = $this->tournament->fixtures()->sole();

        $this->putJson($this->url("/fixtures/{$fixture->id}"), ['match_date' => '2027-01-20', $field => $value])
            ->assertBadRequest()
            ->assertJsonPath("error.{$field}.0", $message);

        $this->assertSame('2027-01-16', $fixture->refresh()->match_date->toDateString());
    }

    public function test_only_this_tournaments_matches_can_be_changed_through_it(): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();
        $fixture = $this->tournament->fixtures()->sole();
        $other = Tournament::factory()->for($this->tournament->league)->create();

        foreach (["/api/v1/tournaments/{$other->id}/fixtures/{$fixture->id}", $this->url('/fixtures/999')] as $url) {
            $this->putJson($url, ['match_date' => '2027-01-20'])
                ->assertNotFound()
                ->assertExactJson(['success' => false, 'message' => 'Partido no encontrado.']);
        }
    }

    // Deleting

    public function test_the_responsible_user_deletes_the_schedule_and_makes_another(): void
    {
        $this->putIn(4);
        $this->generate()->assertOk();
        $other = Tournament::factory()->create();
        Fixture::query()->first()->replicate()->fill(['tournament_id' => $other->id])->save();

        $this->deleteJson($this->url())
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Partidos eliminados correctamente.']);

        $this->assertSame(0, $this->tournament->fixtures()->count());
        $this->assertSame(1, $other->fixtures()->count());

        $this->generate()->assertOk()->assertJsonCount(6, 'data');
    }

    public function test_deleting_a_schedule_that_is_not_there_changes_nothing(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->deleteJson($this->url())->assertOk();
    }

    // What stays as it is while there are fixtures

    public function test_the_teams_stay_while_there_are_fixtures(): void
    {
        $teams = $this->putIn(2);
        $new = Team::factory()->create();
        $this->generate()->assertOk();
        $refusal = [
            'success' => false,
            'message' => 'El torneo ya tiene partidos. Elimínalos para poder agregar o quitar equipos.',
        ];

        $this->postJson($this->url('/teams'), ['team_id' => $new->id])->assertConflict()->assertExactJson($refusal);
        $this->deleteJson($this->url("/teams/{$teams[0]->id}"))->assertConflict()->assertExactJson($refusal);

        $this->assertEqualsCanonicalizing(
            [$teams[0]->id, $teams[1]->id],
            $this->tournament->teamEntries()->pluck('team_id')->all(),
        );

        // What already holds still succeeds.
        $this->postJson($this->url('/teams'), ['team_id' => $teams[0]->id])->assertOk();
        $this->deleteJson($this->url("/teams/{$new->id}"))->assertOk();

        $this->deleteJson($this->url())->assertOk();
        $this->postJson($this->url('/teams'), ['team_id' => $new->id])->assertOk();
        $this->deleteJson($this->url("/teams/{$teams[0]->id}"))->assertOk();
    }

    public function test_the_start_date_and_format_stay_while_there_are_fixtures(): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();
        $same = [
            'tournament_name' => 'Clausura 2027',
            'sport' => 1,
            'description' => 'Con otro nombre.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-01-16',
            'format' => 1,
        ];

        $this->putJson($this->url(''), [...$same, 'tournament_name' => 'Otro', 'start_date' => '2027-02-01', 'format' => 2])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => [
                'start_date' => ['El torneo ya tiene partidos. Elimínalos para poder cambiar la fecha de inicio.'],
                'format' => ['El torneo ya tiene partidos. Elimínalos para poder cambiar el formato.'],
            ]]);
        $this->assertNotSame('Otro', $this->tournament->refresh()->tournament_name);

        // Everything else can change.
        $this->putJson($this->url(''), $same)->assertOk();
        $this->assertSame('Clausura 2027', $this->tournament->refresh()->tournament_name);

        $this->deleteJson($this->url())->assertOk();
        $this->putJson($this->url(''), [...$same, 'format' => 2])->assertOk();
    }

    // Who may, and which tournaments

    public function test_nobody_else_changes_the_schedule(): void
    {
        $teams = $this->putIn(2);
        $this->generate()->assertOk();
        $fixture = $this->tournament->fixtures()->sole();
        // Not even a captain whose team plays in it.
        Sanctum::actingAs($teams[0]->captain);

        $this->postJson($this->url())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede crear los partidos de sus torneos.']);
        $this->putJson($this->url("/fixtures/{$fixture->id}"), [])
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede modificar los partidos de sus torneos.']);
        $this->deleteJson($this->url())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede eliminar los partidos de sus torneos.']);

        $this->assertDatabaseCount('fixtures', 1);
    }

    #[DataProvider('goneProvider')]
    public function test_a_tournament_that_is_gone_returns_404(string $case): void
    {
        $this->putIn(2);
        $this->generate()->assertOk();
        $fixture = $this->tournament->fixtures()->sole();

        'deleted' === $case ? $this->tournament->delete() : $this->tournament->league->delete();

        foreach ([
            $this->getJson($this->url()),
            $this->postJson($this->url()),
            $this->putJson($this->url("/fixtures/{$fixture->id}"), ['match_date' => '2027-01-20']),
            $this->deleteJson($this->url()),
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
        $this->getJson($this->url())->assertUnauthorized();
        $this->postJson($this->url())->assertUnauthorized();
        $this->putJson($this->url('/fixtures/1'))->assertUnauthorized();
        $this->deleteJson($this->url())->assertUnauthorized();
    }
}
