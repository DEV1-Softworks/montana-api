<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TeamsTest extends TestCase
{
    use RefreshDatabase;

    private function teamPayload(array $overrides = []): array
    {
        return array_merge([
            'team_name' => 'Team Rex',
            'sport' => 1,
            'foundation_date' => '2023-08-19',
            'brochure' => 'Lorem ipsum dolor sit amet',
        ], $overrides);
    }

    public function test_user_can_create_a_team_and_becomes_its_captain(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams', $this->teamPayload())
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertDatabaseHas('teams', [
            'team_name' => 'Team Rex',
            'captain_user_id' => $user->id,
        ]);
    }

    public function test_create_returns_the_new_team_as_get_would(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        $created = $this->postJson('/api/v1/teams', $this->teamPayload())
            ->assertOk()
            ->assertJsonPath('message', 'Equipo creado correctamente.')
            ->assertJsonPath('data.team_name', 'Team Rex')
            ->assertJsonPath('data.captain_user_id', $user->id)
            ->json('data');

        $team = Team::sole();
        $this->assertSame($team->id, $created['id']);
        $this->assertSame($this->getJson("/api/v1/teams/{$team->id}")->json('data'), $created);
    }

    public function test_team_names_fit_their_column(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->for($user, 'captain')->create();
        $longName = str_repeat('a', 256);

        $this->postJson('/api/v1/teams', $this->teamPayload(['team_name' => $longName]))
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_name'], 'error');
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['team_name' => $longName]))
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_name'], 'error');

        $this->postJson('/api/v1/teams', $this->teamPayload(['team_name' => str_repeat('a', 255)]))
            ->assertOk();
    }

    public function test_the_logo_and_brochure_are_checked(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->for($user, 'captain')->create(['brochure' => 'Antes']);

        foreach ([
            'team_logo' => ['http://example.com/logo.png', 'javascript:alert(1)', 'logo.png', 'https://example.com/'.str_repeat('a', 236)],
            'brochure' => [str_repeat('a', 256), ['Lorem ipsum']],
        ] as $field => $values) {
            foreach ($values as $value) {
                $this->postJson('/api/v1/teams', $this->teamPayload([$field => $value]))
                    ->assertStatus(400)
                    ->assertJsonValidationErrors([$field], 'error');
                $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload([$field => $value]))
                    ->assertStatus(400)
                    ->assertJsonValidationErrors([$field], 'error');
            }
        }

        $this->assertSame(1, Team::count());
        $this->assertSame('Antes', $team->fresh()->brochure);
    }

    public function test_a_logo_link_and_a_brochure_that_fit_are_saved(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams', $this->teamPayload([
            'team_logo' => 'https://example.com/logos/rex.png',
            'brochure' => str_repeat('a', 255),
        ]))->assertOk();

        $this->assertDatabaseHas('teams', [
            'team_logo' => 'https://example.com/logos/rex.png',
            'brochure' => str_repeat('a', 255),
        ]);

        $this->postJson('/api/v1/teams', $this->teamPayload(['team_logo' => null, 'brochure' => null]))
            ->assertOk()
            ->assertJsonPath('data.team_logo', null)
            ->assertJsonPath('data.brochure', null);
    }

    public function test_captain_cannot_be_spoofed_on_create(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $other = User::factory()->create();

        $this->postJson('/api/v1/teams', $this->teamPayload(['captain_user_id' => $other->id]))
            ->assertOk();

        $this->assertDatabaseHas('teams', ['captain_user_id' => $user->id]);
        $this->assertDatabaseMissing('teams', ['captain_user_id' => $other->id]);
    }

    public function test_create_team_validates_input(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams', [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_name', 'foundation_date'], 'error');
    }

    public function test_user_only_lists_teams_they_captain(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        Team::factory()->count(2)->for($user, 'captain')->create();
        Team::factory()->create();

        $this->getJson('/api/v1/teams')
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(2, 'data');
    }

    public function test_get_team_by_id(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['team_name' => 'Los Pumas']);

        $this->getJson("/api/v1/teams/{$team->id}")
            ->assertOk()
            ->assertJsonPath('data.id', $team->id)
            ->assertJsonPath('data.team_name', 'Los Pumas');
    }

    public function test_get_unknown_team_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson('/api/v1/teams/999')
            ->assertNotFound()
            ->assertJson(['success' => false, 'message' => 'No se encontró el equipo.']);
    }

    public function test_non_numeric_team_id_does_not_match_a_route(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson('/api/v1/teams/abc')->assertNotFound();
    }

    public function test_captain_can_update_their_team(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->for($user, 'captain')->create();

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['team_name' => 'Team Rex 2']))
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSame('Team Rex 2', $team->fresh()->team_name);
    }

    public function test_updating_keeps_what_is_not_sent(): void
    {
        $captain = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create([
            'captain_user_id' => $captain->id,
            'team_logo' => 'https://example.com/logo.png',
            'brochure' => 'Equipo fundado en el barrio.',
        ]);

        // All the web app sends.
        $this->putJson("/api/v1/teams/{$team->id}", ['team_name' => 'Halcones', 'sport' => 1, 'foundation_date' => '2024-02-01'])
            ->assertOk();

        $team->refresh();
        $this->assertSame('Halcones', $team->team_name);
        $this->assertSame('https://example.com/logo.png', $team->team_logo);
        $this->assertSame('Equipo fundado en el barrio.', $team->brochure);
    }

    public function test_update_validates_input(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->for($user, 'captain')->create();

        $this->putJson("/api/v1/teams/{$team->id}", [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_name', 'foundation_date'], 'error');
    }

    public function test_update_unknown_team_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->putJson('/api/v1/teams/999', $this->teamPayload())->assertNotFound();
    }

    public function test_non_captain_cannot_update_a_team(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['team_name' => 'Original']);

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['team_name' => 'Hacked']))
            ->assertForbidden()
            ->assertJson(['success' => false]);

        $this->assertSame('Original', $team->fresh()->team_name);
    }

    public function test_captain_can_delete_their_team(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->for($user, 'captain')->create();

        $this->deleteJson("/api/v1/teams/{$team->id}")
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($team);
    }

    public function test_non_captain_cannot_delete_a_team(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create();

        $this->deleteJson("/api/v1/teams/{$team->id}")->assertForbidden();

        $this->assertNotSoftDeleted($team);
    }

    public function test_delete_unknown_team_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->deleteJson('/api/v1/teams/999')->assertNotFound();
    }

    // Sport

    public function test_a_team_has_the_sport_it_was_created_with(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $id = $this->postJson('/api/v1/teams', $this->teamPayload(['sport' => 2]))
            ->assertOk()
            ->assertJsonPath('data.sport', 2)
            ->json('data.id');

        $this->getJson("/api/v1/teams/{$id}")->assertOk()->assertJsonPath('data.sport', 2);
        $this->getJson('/api/v1/teams')->assertOk()->assertJsonPath('data.0.sport', 2);
    }

    #[DataProvider('badSportProvider')]
    public function test_a_team_needs_a_sport_that_exists(mixed $sport, string $message): void
    {
        $captain = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['captain_user_id' => $captain->id]);
        $expected = ['success' => false, 'error' => ['sport' => [$message]]];

        $this->postJson('/api/v1/teams', $this->teamPayload(['sport' => $sport]))->assertBadRequest()->assertExactJson($expected);
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => $sport]))->assertBadRequest()->assertExactJson($expected);
        $this->assertSame(Sport::Soccer, $team->refresh()->sport);
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badSportProvider(): array
    {
        return [
            'none' => [null, 'El campo deporte es obligatorio.'],
            'one that does not exist' => [3, 'El valor del campo deporte no es válido.'],
            'a name' => ['soccer', 'El campo deporte debe ser un número entero.'],
        ];
    }

    public function test_a_team_changes_sport_while_it_is_in_no_tournament(): void
    {
        $captain = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['captain_user_id' => $captain->id]);

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => 2]))->assertOk();

        $this->assertSame(Sport::AmericanFootball, $team->refresh()->sport);
    }

    public function test_a_team_in_a_tournament_keeps_its_sport(): void
    {
        $captain = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['captain_user_id' => $captain->id]);
        $tournament = Tournament::factory()->create();
        $tournament->teamEntries()->create(['team_id' => $team->id]);

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => 2, 'team_name' => 'Otro']))
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => [
                'sport' => ['El equipo ya está en un torneo. Mientras lo esté no puede cambiar de deporte.'],
            ]]);
        $name = $team->team_name;
        $this->assertSame([Sport::Soccer, $name], [$team->refresh()->sport, $team->team_name]);

        // Everything else can still change.
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['team_name' => 'Otro']))->assertOk();
        $this->assertSame('Otro', $team->refresh()->team_name);

        // A tournament that is gone, on its own or with its league, holds nobody.
        $tournament->delete();
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => 2]))->assertOk();
        $this->assertSame(Sport::AmericanFootball, $team->refresh()->sport);

        $inDeletedLeague = Tournament::factory()->create(['sport' => Sport::AmericanFootball]);
        $inDeletedLeague->teamEntries()->create(['team_id' => $team->id]);
        $inDeletedLeague->league->delete();
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => 1]))->assertOk();
    }
}
