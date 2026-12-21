<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TournamentsTest extends TestCase
{
    use RefreshDatabase;

    private function tournamentPayload(array $overrides = []): array
    {
        return array_merge([
            'tournament_name' => 'Apertura 2027',
            'sport' => 1,
            'description' => 'Torneo de liga, todos contra todos.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-01-16',
            'format' => 2,
        ], $overrides);
    }

    /**
     * A league and the user responsible for it.
     *
     * @return array{0: League, 1: User}
     */
    private function managedLeague(): array
    {
        $responsible = User::factory()->create();

        return [League::factory()->for($responsible, 'responsible')->create(), $responsible];
    }

    /**
     * A tournament and the user responsible for its league.
     *
     * @return array{0: Tournament, 1: User}
     */
    private function managedTournament(): array
    {
        [$league, $responsible] = $this->managedLeague();

        return [Tournament::factory()->for($league)->create(), $responsible];
    }

    // Listing

    public function test_list_tournaments_of_a_league(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->create();
        Tournament::factory()->count(2)->for($league)->create();
        Tournament::factory()->create();

        $this->getJson("/api/v1/leagues/{$league->id}/tournaments")
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(2, 'data');
    }

    public function test_league_without_tournaments_returns_empty_list(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->create();

        $this->getJson("/api/v1/leagues/{$league->id}/tournaments")
            ->assertOk()
            ->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_list_tournaments_of_an_unknown_league_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson('/api/v1/leagues/999/tournaments')
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Liga no encontrada.']);
    }

    public function test_list_tournaments_of_a_deleted_league_returns_404(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $tournament->league->delete();
        Sanctum::actingAs($responsible);

        $this->getJson("/api/v1/leagues/{$tournament->league_id}/tournaments")
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Liga no encontrada.']);
    }

    public function test_tournaments_require_authentication(): void
    {
        $this->getJson('/api/v1/leagues/1/tournaments')->assertUnauthorized();
    }

    /**
     * @return array<string, array{0: string, 1: string}>
     */
    public static function writes(): array
    {
        return [
            'create' => ['POST', '/api/v1/leagues/1/tournaments'],
            'update' => ['PUT', '/api/v1/tournaments/1'],
            'delete' => ['DELETE', '/api/v1/tournaments/1'],
        ];
    }

    #[DataProvider('writes')]
    public function test_changing_tournaments_requires_authentication(string $method, string $uri): void
    {
        $this->json($method, $uri, $this->tournamentPayload())->assertUnauthorized();
    }

    // Creating

    public function test_the_responsible_user_creates_a_tournament_in_the_league(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $response = $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload())
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Torneo creado correctamente.']);

        $tournament = Tournament::sole();

        $response->assertJsonPath('data', $tournament->toArray());
        $this->assertSame($league->id, $tournament->league_id);
        $this->assertSame('Apertura 2027', $tournament->tournament_name);
        $this->assertSame('Torneo de liga, todos contra todos.', $tournament->description);
        $this->assertSame('https://example.com/reglamento.pdf', $tournament->rules_url);
        $this->assertSame('2027-01-16', $tournament->start_date->toDateString());
        $this->assertSame(TournamentFormat::DoubleRoundRobin, $tournament->format);
    }

    public function test_a_new_tournament_shows_up_in_its_league(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload())->assertOk();

        $this->getJson("/api/v1/leagues/{$league->id}/tournaments")
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.tournament_name', 'Apertura 2027')
            ->assertJsonPath('data.0.start_date', '2027-01-16')
            ->assertJsonPath('data.0.format', 2);
    }

    public function test_nobody_else_creates_a_tournament_in_the_league(): void
    {
        [$league] = $this->managedLeague();
        Sanctum::actingAs(User::factory()->create());

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede crear torneos en ella.']);

        $this->assertDatabaseCount('tournaments', 0);
    }

    public function test_others_are_turned_away_from_creating_before_their_input_is_checked(): void
    {
        [$league] = $this->managedLeague();
        Sanctum::actingAs(User::factory()->create());

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", [])->assertForbidden();
    }

    public function test_a_tournament_is_created_in_the_league_of_the_address(): void
    {
        [$league, $responsible] = $this->managedLeague();
        $anotherLeague = League::factory()->create();
        Sanctum::actingAs($responsible);

        $this->postJson(
            "/api/v1/leagues/{$league->id}/tournaments",
            $this->tournamentPayload(['league_id' => $anotherLeague->id]),
        )->assertOk();

        $this->assertSame($league->id, Tournament::sole()->league_id);
    }

    public function test_create_tournament_validates_input(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", ['rules_url' => 'http://example.com/reglamento.pdf'])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['tournament_name', 'description', 'rules_url', 'start_date', 'format'], 'error')
            ->assertJsonMissingValidationErrors(['league_id'], 'error');

        $this->assertDatabaseCount('tournaments', 0);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function linksThatAreNotHttps(): array
    {
        return [
            'http' => ['http://example.com/reglamento.pdf'],
            'javascript' => ['javascript:alert(1)'],
            'no scheme' => ['example.com/reglamento.pdf'],
        ];
    }

    #[DataProvider('linksThatAreNotHttps')]
    public function test_the_rules_must_be_an_https_link(string $link): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(['rules_url' => $link]))
            ->assertStatus(400)
            ->assertJsonValidationErrors(['rules_url'], 'error');
    }

    /**
     * @return array<string, array{0: string, 1: mixed, 2: string}>
     */
    public static function badDatesAndFormats(): array
    {
        $date = 'El campo fecha de inicio debe tener el formato Y-m-d.';

        return [
            'a day that does not exist' => ['start_date', '2027-02-30', $date],
            'a date written another way' => ['start_date', '16/01/2027', $date],
            'a date in words' => ['start_date', 'tomorrow', $date],
            'an unknown format' => ['format', 3, 'El valor del campo formato no es válido.'],
            'a format by name' => ['format', 'SingleRoundRobin', 'El campo formato debe ser un número entero.'],
        ];
    }

    #[DataProvider('badDatesAndFormats')]
    public function test_the_start_date_and_format_must_be_valid(string $field, mixed $value, string $message): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);
        $payload = $this->tournamentPayload([$field => $value]);

        $this->postJson("/api/v1/leagues/{$tournament->league_id}/tournaments", $payload)
            ->assertStatus(400)
            ->assertJsonPath("error.{$field}.0", $message);
        $this->putJson("/api/v1/tournaments/{$tournament->id}", $payload)
            ->assertStatus(400)
            ->assertJsonPath("error.{$field}.0", $message);

        $this->assertDatabaseCount('tournaments', 1);
    }

    public function test_a_tournament_may_have_started_already(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(['start_date' => '2020-02-01']))
            ->assertOk()
            ->assertJsonPath('data.start_date', '2020-02-01');
    }

    public function test_tournaments_from_before_dates_and_formats_have_neither(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $tournament->update(['start_date' => null, 'format' => null]);
        Sanctum::actingAs($responsible);

        $this->getJson("/api/v1/leagues/{$tournament->league_id}/tournaments")
            ->assertOk()
            ->assertJsonPath('data.0.start_date', null)
            ->assertJsonPath('data.0.format', null);
    }

    public function test_create_tournament_in_unknown_league_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues/999/tournaments', $this->tournamentPayload())
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Liga no encontrada.']);
    }

    public function test_create_tournament_in_deleted_league_returns_404(): void
    {
        [$league, $responsible] = $this->managedLeague();
        $league->delete();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload())->assertNotFound();

        $this->assertDatabaseCount('tournaments', 0);
    }

    // Updating

    public function test_the_responsible_user_updates_the_tournament(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['tournament_name' => 'Clausura 2027']))
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Torneo actualizado correctamente.']);

        $tournament->refresh();

        $this->assertSame('Clausura 2027', $tournament->tournament_name);
        $this->assertSame('Torneo de liga, todos contra todos.', $tournament->description);
        $this->assertSame('https://example.com/reglamento.pdf', $tournament->rules_url);
        $this->assertSame('2027-01-16', $tournament->start_date->toDateString());
        $this->assertSame(TournamentFormat::DoubleRoundRobin, $tournament->format);
    }

    public function test_nobody_else_updates_the_tournament(): void
    {
        [$tournament] = $this->managedTournament();
        Sanctum::actingAs(User::factory()->create());

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['tournament_name' => 'Torneo Robado']))
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede modificar sus torneos.']);

        $this->assertSame($tournament->tournament_name, $tournament->fresh()->tournament_name);
    }

    public function test_others_are_turned_away_from_updating_before_their_input_is_checked(): void
    {
        [$tournament] = $this->managedTournament();
        Sanctum::actingAs(User::factory()->create());

        $this->putJson("/api/v1/tournaments/{$tournament->id}", [])->assertForbidden();
    }

    public function test_updating_never_moves_the_tournament_to_another_league(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $anotherLeague = League::factory()->for($responsible, 'responsible')->create();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['league_id' => $anotherLeague->id]))
            ->assertOk();

        $this->assertSame($tournament->league_id, $tournament->fresh()->league_id);
    }

    public function test_update_tournament_validates_input(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", ['tournament_name' => str_repeat('a', 256)])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['tournament_name', 'description', 'rules_url', 'start_date', 'format'], 'error');

        $this->assertSame($tournament->tournament_name, $tournament->fresh()->tournament_name);
    }

    public function test_update_unknown_tournament_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->putJson('/api/v1/tournaments/999', $this->tournamentPayload())
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    public function test_update_deleted_tournament_returns_404(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $tournament->delete();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload())->assertNotFound();
    }

    public function test_a_tournament_of_a_deleted_league_cannot_be_updated(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $tournament->league->delete();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['tournament_name' => 'Clausura 2027']))
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);

        $this->assertSame($tournament->tournament_name, $tournament->fresh()->tournament_name);
    }

    // Deleting

    public function test_the_responsible_user_deletes_the_tournament(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}")
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Torneo eliminado correctamente.']);

        $this->assertSoftDeleted($tournament);
    }

    public function test_a_deleted_tournament_leaves_its_league(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $staying = Tournament::factory()->for($tournament->league)->create();
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}")->assertOk();

        $this->getJson("/api/v1/leagues/{$tournament->league_id}/tournaments")
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $staying->id);
    }

    public function test_nobody_else_deletes_the_tournament(): void
    {
        [$tournament] = $this->managedTournament();
        Sanctum::actingAs(User::factory()->create());

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}")
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede eliminar sus torneos.']);

        $this->assertNotSoftDeleted($tournament);
    }

    public function test_delete_unknown_tournament_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->deleteJson('/api/v1/tournaments/999')
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    public function test_delete_an_already_deleted_tournament_returns_404(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $tournament->delete();
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}")->assertNotFound();
    }

    public function test_a_tournament_of_a_deleted_league_cannot_be_deleted(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $tournament->league->delete();
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}")->assertNotFound();

        $this->assertNotSoftDeleted($tournament);
    }

    // Retrying

    public function test_a_retried_create_makes_one_tournament(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);
        $headers = ['Idempotency-Key' => 'crear-apertura-2027'];

        $first = $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(), $headers)->assertOk();
        $retry = $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(), $headers)->assertOk();

        $this->assertDatabaseCount('tournaments', 1);
        $this->assertSame($first->json('data.id'), $retry->json('data.id'));
    }

    // Sport

    public function test_a_tournament_has_the_sport_it_was_created_with(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(['sport' => 2]))
            ->assertOk()
            ->assertJsonPath('data.sport', 2);

        $this->getJson("/api/v1/leagues/{$league->id}/tournaments")->assertOk()->assertJsonPath('data.0.sport', 2);
    }

    #[DataProvider('badSportProvider')]
    public function test_a_tournament_needs_a_sport_that_exists(mixed $sport, string $message): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);
        $expected = ['success' => false, 'error' => ['sport' => [$message]]];

        $this->postJson("/api/v1/leagues/{$tournament->league_id}/tournaments", $this->tournamentPayload(['sport' => $sport]))
            ->assertBadRequest()
            ->assertExactJson($expected);
        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['sport' => $sport]))
            ->assertBadRequest()
            ->assertExactJson($expected);
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badSportProvider(): array
    {
        return [
            'none' => [null, 'El campo deporte es obligatorio.'],
            'one that does not exist' => [0, 'El valor del campo deporte no es válido.'],
            'a name' => ['americano', 'El campo deporte debe ser un número entero.'],
        ];
    }

    public function test_a_tournament_keeps_its_sport_while_it_has_teams(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);
        $url = "/api/v1/tournaments/{$tournament->id}";
        $team = Team::factory()->create();

        $this->putJson($url, $this->tournamentPayload(['sport' => 2]))->assertOk();
        $this->putJson($url, $this->tournamentPayload(['sport' => 1]))->assertOk();
        $tournament->teamEntries()->create(['team_id' => $team->id]);

        $this->putJson($url, $this->tournamentPayload(['sport' => 2, 'tournament_name' => 'Otro']))
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => [
                'sport' => ['El torneo ya tiene equipos. Quítalos para poder cambiar el deporte.'],
            ]]);
        $this->assertSame([Sport::Soccer, 'Apertura 2027'], [$tournament->refresh()->sport, $tournament->tournament_name]);

        // Everything else can still change.
        $this->putJson($url, $this->tournamentPayload(['tournament_name' => 'Otro']))->assertOk();

        // A team its captain deleted can't be taken out, and doesn't count.
        $team->delete();
        $this->putJson($url, $this->tournamentPayload(['sport' => 2]))->assertOk();
        $this->assertSame(Sport::AmericanFootball, $tournament->refresh()->sport);
    }

    // The yellow cards that suspend a player

    public function test_a_soccer_tournament_starts_with_the_usual_limit_of_yellow_cards(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload())
            ->assertOk()
            ->assertJsonPath('data.yellow_card_limit', 5);

        $this->getJson("/api/v1/leagues/{$league->id}/tournaments")->assertOk()->assertJsonPath('data.0.yellow_card_limit', 5);
    }

    public function test_a_tournament_can_set_its_own_limit_or_have_none(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);
        $url = "/api/v1/leagues/{$league->id}/tournaments";

        $this->postJson($url, $this->tournamentPayload(['yellow_card_limit' => 3]))->assertOk()->assertJsonPath('data.yellow_card_limit', 3);
        // None: yellow cards never add up to a suspension.
        $this->postJson($url, $this->tournamentPayload(['yellow_card_limit' => null]))->assertOk()->assertJsonPath('data.yellow_card_limit', null);
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badLimitProvider(): array
    {
        return [
            'one, which every yellow card would reach' => [1, 'El campo amarillas para suspender debe estar entre 2 y 10.'],
            'too many' => [11, 'El campo amarillas para suspender debe estar entre 2 y 10.'],
            'a word' => ['cinco', 'El campo amarillas para suspender debe ser un número entero.'],
            'a fraction' => [2.5, 'El campo amarillas para suspender debe ser un número entero.'],
        ];
    }

    #[DataProvider('badLimitProvider')]
    public function test_the_limit_of_yellow_cards_must_be_valid(mixed $limit, string $message): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        foreach ([['POST', "/api/v1/leagues/{$tournament->league_id}/tournaments"], ['PUT', "/api/v1/tournaments/{$tournament->id}"]] as [$method, $url]) {
            $this->json($method, $url, $this->tournamentPayload(['yellow_card_limit' => $limit]))
                ->assertBadRequest()
                ->assertJsonPath('error.yellow_card_limit.0', $message);
        }

        $this->assertSame(5, $tournament->refresh()->yellow_card_limit);
    }

    public function test_updating_changes_the_limit_and_keeps_it_when_it_does_not_say(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);
        $url = "/api/v1/tournaments/{$tournament->id}";

        $this->putJson($url, $this->tournamentPayload(['yellow_card_limit' => 3]))->assertOk();
        $this->assertSame(3, $tournament->refresh()->yellow_card_limit);

        // A change made by an app from before there was a limit.
        $this->putJson($url, $this->tournamentPayload(['tournament_name' => 'Clausura 2027']))->assertOk();
        $this->assertSame(3, $tournament->refresh()->yellow_card_limit);
        $this->assertSame('Clausura 2027', $tournament->tournament_name);

        $this->putJson($url, $this->tournamentPayload(['yellow_card_limit' => null]))->assertOk();
        $this->assertNull($tournament->refresh()->yellow_card_limit);

        $this->putJson($url, $this->tournamentPayload())->assertOk();
        $this->assertNull($tournament->refresh()->yellow_card_limit);
    }

    public function test_the_limit_can_change_while_the_tournament_has_teams_and_fixtures(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        [$home, $away] = Team::factory()->count(2)->create()->all();
        $tournament->teamEntries()->createMany([['team_id' => $home->id], ['team_id' => $away->id]]);
        $tournament->fixtures()->create(['round' => 1, 'home_team_id' => $home->id, 'away_team_id' => $away->id, 'match_date' => '2027-01-16']);
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload([
            'start_date' => $tournament->start_date->toDateString(),
            'format' => $tournament->format->value,
            'yellow_card_limit' => 4,
        ]))->assertOk();

        $this->assertSame(4, $tournament->refresh()->yellow_card_limit);
    }

    public function test_american_football_has_no_limit_of_yellow_cards_whatever_is_sent(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $id = $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(['sport' => 2, 'yellow_card_limit' => 3]))
            ->assertOk()
            ->assertJsonPath('data.yellow_card_limit', null)
            ->json('data.id');
        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", $this->tournamentPayload(['sport' => 2]))
            ->assertOk()
            ->assertJsonPath('data.yellow_card_limit', null);

        $this->putJson("/api/v1/tournaments/{$id}", $this->tournamentPayload(['sport' => 2, 'yellow_card_limit' => 4]))->assertOk();
        $this->assertNull(Tournament::findOrFail($id)->yellow_card_limit);
        // It is still checked, like any other field.
        $this->putJson("/api/v1/tournaments/{$id}", $this->tournamentPayload(['sport' => 2, 'yellow_card_limit' => 99]))->assertBadRequest();
    }

    public function test_a_tournament_that_changes_sport_takes_or_loses_its_limit(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);
        $url = "/api/v1/tournaments/{$tournament->id}";
        $tournament->update(['yellow_card_limit' => 3]);

        $this->putJson($url, $this->tournamentPayload(['sport' => 2]))->assertOk();
        $this->assertNull($tournament->refresh()->yellow_card_limit);

        // Back to soccer: it starts like a new one, unless the change says.
        $this->putJson($url, $this->tournamentPayload(['sport' => 1]))->assertOk();
        $this->assertSame(5, $tournament->refresh()->yellow_card_limit);

        $tournament->update(['sport' => Sport::AmericanFootball]);
        $this->putJson($url, $this->tournamentPayload(['sport' => 1, 'yellow_card_limit' => null]))->assertOk();
        $this->assertNull($tournament->refresh()->yellow_card_limit);

        $tournament->update(['sport' => Sport::AmericanFootball]);
        $this->putJson($url, $this->tournamentPayload(['sport' => 1, 'yellow_card_limit' => 7]))->assertOk();
        $this->assertSame(7, $tournament->refresh()->yellow_card_limit);
    }
}
