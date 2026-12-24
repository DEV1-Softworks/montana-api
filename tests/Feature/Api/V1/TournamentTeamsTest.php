<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TournamentTeamsTest extends TestCase
{
    use RefreshDatabase;

    /**
     * A tournament and the user responsible for its league.
     *
     * @return array{0: Tournament, 1: User}
     */
    private function managedTournament(): array
    {
        $responsible = User::factory()->create();
        $league = League::factory()->for($responsible, 'responsible')->create();

        return [Tournament::factory()->for($league)->create(), $responsible];
    }

    private function putIn(Tournament $tournament, Team $team): void
    {
        $tournament->teamEntries()->create(['team_id' => $team->id]);
    }

    // Listing

    public function test_anyone_signed_in_sees_the_teams_by_name(): void
    {
        [$tournament] = $this->managedTournament();
        $toros = Team::factory()->create(['team_name' => 'Toros']);
        $halcones = Team::factory()->create(['team_name' => 'Halcones']);
        $this->putIn($tournament, $toros);
        $this->putIn($tournament, $halcones);
        // Another tournament's team, and one in none.
        $this->putIn(Tournament::factory()->create(), Team::factory()->create());
        Team::factory()->create();
        Sanctum::actingAs(User::factory()->create());

        $this->getJson("/api/v1/tournaments/{$tournament->id}/teams")
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => [
                    [...$halcones->refresh()->toArray(), 'group_number' => null],
                    [...$toros->refresh()->toArray(), 'group_number' => null],
                ],
            ]);
    }

    public function test_a_tournament_starts_without_teams(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        $this->getJson("/api/v1/tournaments/{$tournament->id}/teams")
            ->assertOk()
            ->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_deleted_teams_leave_the_list(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $team = Team::factory()->create();
        $this->putIn($tournament, $team);
        $team->delete();
        Sanctum::actingAs($responsible);

        $this->getJson("/api/v1/tournaments/{$tournament->id}/teams")
            ->assertOk()
            ->assertJsonCount(0, 'data');
    }

    // Adding

    public function test_the_leagues_responsible_user_adds_a_team(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $team = Team::factory()->create();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $team->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Equipo agregado al torneo correctamente.']);

        $this->assertDatabaseHas('tournament_teams', ['tournament_id' => $tournament->id, 'team_id' => $team->id]);
    }

    public function test_adding_a_team_twice_keeps_it_in_once(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $team = Team::factory()->create();
        Sanctum::actingAs($responsible);

        foreach ([1, 2] as $_) {
            $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $team->id])->assertOk();
        }

        $this->assertDatabaseCount('tournament_teams', 1);
    }

    public function test_the_database_refuses_the_same_team_twice(): void
    {
        [$tournament] = $this->managedTournament();
        $team = Team::factory()->create();
        $this->putIn($tournament, $team);

        $this->expectException(UniqueConstraintViolationException::class);

        $this->putIn($tournament, $team);
    }

    public function test_a_team_may_play_several_tournaments(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $other = Tournament::factory()->for($tournament->league)->create();
        $team = Team::factory()->create();
        $this->putIn($other, $team);
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $team->id])->assertOk();

        $this->assertDatabaseCount('tournament_teams', 2);
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badTeamProvider(): array
    {
        return [
            'no team' => [null, 'El campo equipo es obligatorio.'],
            'not a number' => ['Toros', 'El campo equipo debe ser un número entero.'],
            'unknown team' => [999, 'Ese equipo ya no existe.'],
        ];
    }

    #[DataProvider('badTeamProvider')]
    public function test_the_team_has_to_exist(mixed $teamId, string $message): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $teamId])
            ->assertBadRequest()
            ->assertJsonPath('error.team_id.0', $message);

        $this->assertDatabaseCount('tournament_teams', 0);
    }

    public function test_a_deleted_team_cannot_be_added(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $team = Team::factory()->create();
        $team->delete();
        Sanctum::actingAs($responsible);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $team->id])
            ->assertBadRequest()
            ->assertJsonPath('error.team_id.0', 'Ese equipo ya no existe.');
    }

    // Removing

    public function test_the_leagues_responsible_user_removes_a_team(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $leaving = Team::factory()->create();
        $staying = Team::factory()->create();
        $this->putIn($tournament, $leaving);
        $this->putIn($tournament, $staying);
        $other = Tournament::factory()->create();
        $this->putIn($other, $leaving);
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}/teams/{$leaving->id}")
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Equipo quitado del torneo correctamente.']);

        $this->assertDatabaseMissing('tournament_teams', ['tournament_id' => $tournament->id, 'team_id' => $leaving->id]);
        $this->assertDatabaseHas('tournament_teams', ['tournament_id' => $tournament->id, 'team_id' => $staying->id]);
        $this->assertDatabaseHas('tournament_teams', ['tournament_id' => $other->id, 'team_id' => $leaving->id]);
        $this->assertNotSoftDeleted($leaving);
    }

    public function test_removing_a_team_that_is_not_in_changes_nothing(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}/teams/999")
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El equipo no estaba en el torneo.']);
    }

    public function test_a_removed_team_can_come_back(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $team = Team::factory()->create();
        $this->putIn($tournament, $team);
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/tournaments/{$tournament->id}/teams/{$team->id}")->assertOk();
        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $team->id])->assertOk();

        $this->assertDatabaseCount('tournament_teams', 1);
    }

    // Who may, and which tournaments

    public function test_not_even_the_teams_captain_adds_or_removes_it(): void
    {
        [$tournament] = $this->managedTournament();
        $captain = User::factory()->create();
        $in = Team::factory()->for($captain, 'captain')->create();
        $out = Team::factory()->for($captain, 'captain')->create();
        $this->putIn($tournament, $in);
        // Managing another league gives no say in this one.
        League::factory()->for($captain, 'responsible')->create();
        Sanctum::actingAs($captain);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $out->id])
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede agregar equipos a sus torneos.']);
        $this->deleteJson("/api/v1/tournaments/{$tournament->id}/teams/{$in->id}")
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede quitar equipos de sus torneos.']);

        $this->assertDatabaseCount('tournament_teams', 1);
        $this->assertDatabaseHas('tournament_teams', ['team_id' => $in->id]);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function goneProvider(): array
    {
        return ['unknown' => ['unknown'], 'deleted' => ['deleted'], 'in a deleted league' => ['league deleted']];
    }

    #[DataProvider('goneProvider')]
    public function test_a_tournament_that_is_gone_returns_404(string $case): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        $team = Team::factory()->create();
        $this->putIn($tournament, $team);
        $id = 'unknown' === $case ? 999 : $tournament->id;

        if ('deleted' === $case) {
            $tournament->delete();
        } elseif ('league deleted' === $case) {
            $tournament->league->delete();
        }

        Sanctum::actingAs($responsible);

        foreach ([
            $this->getJson("/api/v1/tournaments/{$id}/teams"),
            $this->postJson("/api/v1/tournaments/{$id}/teams", ['team_id' => $team->id]),
            $this->deleteJson("/api/v1/tournaments/{$id}/teams/{$team->id}"),
        ] as $response) {
            $response->assertNotFound()->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
        }
    }

    public function test_visitors_are_turned_away(): void
    {
        [$tournament] = $this->managedTournament();

        $this->getJson("/api/v1/tournaments/{$tournament->id}/teams")->assertUnauthorized();
        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => 1])->assertUnauthorized();
        $this->deleteJson("/api/v1/tournaments/{$tournament->id}/teams/1")->assertUnauthorized();
    }

    // Sport

    public function test_a_team_only_gets_into_a_tournament_of_its_sport(): void
    {
        [$tournament, $responsible] = $this->managedTournament();
        Sanctum::actingAs($responsible);
        $url = "/api/v1/tournaments/{$tournament->id}/teams";
        $team = Team::factory()->create(['sport' => Sport::AmericanFootball]);

        $this->postJson($url, ['team_id' => $team->id])
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Ese equipo juega fútbol americano y este torneo es de fútbol soccer.']);
        $this->assertSame(0, $tournament->teamEntries()->count());

        $tournament->update(['sport' => Sport::AmericanFootball]);
        $this->postJson($url, ['team_id' => $team->id])->assertOk();
        $this->getJson($url)->assertOk()->assertJsonPath('data.0.sport', 2);

        $this->postJson($url, ['team_id' => Team::factory()->create()->id])
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Ese equipo juega fútbol soccer y este torneo es de fútbol americano.']);
        $this->assertSame(1, $tournament->teamEntries()->count());
    }

    public function test_looking_a_captain_up_tells_the_sport_of_each_team(): void
    {
        $captain = User::factory()->create(['email' => 'capitan@gmail.com']);
        Team::factory()->create(['captain_user_id' => $captain->id, 'team_name' => 'Halcones', 'sport' => Sport::AmericanFootball]);
        Team::factory()->create(['captain_user_id' => $captain->id, 'team_name' => 'Toros']);
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/lookup', ['email' => 'capitan@gmail.com'])
            ->assertOk()
            ->assertJsonPath('data.0.sport', 2)
            ->assertJsonPath('data.1.sport', 1);
    }
}
