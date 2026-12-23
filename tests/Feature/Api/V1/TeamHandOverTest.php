<?php

namespace Tests\Feature\Api\V1;

use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * A captain hands their team over to one of its players, who captains it
 * from then on.
 */
class TeamHandOverTest extends TestCase
{
    use RefreshDatabase;

    private User $ana;

    private User $beto;

    private Team $rex;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ana = User::factory()->create(['name' => 'Ana', 'email' => 'ana@example.com']);
        $this->beto = User::factory()->create(['name' => 'Beto', 'email' => 'beto@example.com']);
        $this->rex = Team::factory()->for($this->ana, 'captain')->create(['team_name' => 'Team Rex']);
        $this->rex->members()->create(['user_id' => $this->beto->id]);
    }

    private function handOver(mixed $to = null, ?Team $team = null, array $headers = []): TestResponse
    {
        return $this->putJson('/api/v1/teams/'.($team ?? $this->rex)->id.'/captain', ['user_id' => $to ?? $this->beto->id], $headers);
    }

    private function captainOf(Team $team): int
    {
        return $team->refresh()->captain_user_id;
    }

    public function test_the_captain_hands_the_team_over_to_one_of_its_players(): void
    {
        Sanctum::actingAs($this->ana);

        $this->handOver()
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'message' => 'Equipo cedido correctamente.',
                'data' => $this->rex->refresh()->toArray(),
            ])
            ->assertJsonPath('data.captain_user_id', $this->beto->id);

        $this->assertSame($this->beto->id, $this->captainOf($this->rex));
    }

    public function test_the_team_moves_from_one_captains_list_to_the_others(): void
    {
        Sanctum::actingAs($this->ana);
        $this->handOver()->assertOk();

        $this->getJson('/api/v1/teams')->assertOk()->assertJsonPath('data', []);

        Sanctum::actingAs($this->beto);
        $this->getJson('/api/v1/teams')->assertOk()->assertJsonPath('data.0.team_name', 'Team Rex');
        // League owners find it by its new captain's email, and no longer by the old one's.
        $this->postJson('/api/v1/teams/lookup', ['email' => 'beto@example.com'])->assertOk()->assertJsonCount(1, 'data');
        $this->postJson('/api/v1/teams/lookup', ['email' => 'ana@example.com'])->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_the_new_captain_runs_the_team_and_the_old_one_no_longer_does(): void
    {
        $carla = User::factory()->create();
        Sanctum::actingAs($this->ana);
        $this->handOver()->assertOk();

        $change = ['team_name' => 'Team Rex B', 'sport' => 1, 'foundation_date' => '2023-08-19'];
        $this->putJson("/api/v1/teams/{$this->rex->id}", $change)->assertForbidden();
        $this->postJson("/api/v1/teams/{$this->rex->id}/invitations", ['user_id' => $carla->id])->assertForbidden();
        $this->deleteJson("/api/v1/teams/{$this->rex->id}")->assertForbidden();
        // No longer on it at all: she didn't play, so she doesn't see its players.
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertForbidden();

        Sanctum::actingAs($this->beto);
        $this->putJson("/api/v1/teams/{$this->rex->id}", $change)->assertOk();
        $this->postJson("/api/v1/teams/{$this->rex->id}/invitations", ['user_id' => $carla->id])->assertOk();
        $this->getJson("/api/v1/teams/{$this->rex->id}/invitations")->assertOk()->assertJsonCount(1, 'data');
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertOk()->assertJsonCount(1, 'members');
    }

    public function test_nobodys_place_on_the_team_changes(): void
    {
        // Ana plays too, as captains often do.
        $this->rex->members()->create(['user_id' => $this->ana->id]);
        Sanctum::actingAs($this->ana);

        $this->handOver()->assertOk();

        $this->assertEqualsCanonicalizing([$this->ana->id, $this->beto->id], $this->rex->members()->pluck('user_id')->all());
        // She goes on as a player of his team, and can leave it like any other.
        $this->getJson('/api/v1/user/teams')->assertOk()->assertJsonPath('data.0.team_name', 'Team Rex');
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertOk()->assertJsonCount(2, 'members');
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->rex->id, 'user_id' => $this->ana->id])->assertOk();
        $this->assertSame([$this->beto->id], $this->rex->members()->pluck('user_id')->all());
    }

    public function test_the_team_keeps_its_place_in_its_tournaments(): void
    {
        $tournament = Tournament::factory()->for(League::factory())->create();
        $tournament->teamEntries()->create(['team_id' => $this->rex->id]);
        $rival = Team::factory()->create();
        $match = $tournament->fixtures()->create(['round' => 1, 'home_team_id' => $this->rex->id, 'away_team_id' => $rival->id, 'match_date' => '2027-01-16']);
        Sanctum::actingAs($this->ana);

        $this->handOver()->assertOk();

        $this->assertTrue($this->rex->refresh()->isInATournament());
        $this->getJson("/api/v1/teams/{$this->rex->id}/fixtures")->assertOk()->assertJsonPath('data.0.id', $match->id);
    }

    public function test_it_can_be_handed_back(): void
    {
        $this->rex->members()->create(['user_id' => $this->ana->id]);
        Sanctum::actingAs($this->ana);
        $this->handOver()->assertOk();

        Sanctum::actingAs($this->beto);
        $this->handOver($this->ana->id)->assertOk()->assertJsonPath('data.captain_user_id', $this->ana->id);

        $this->assertSame($this->ana->id, $this->captainOf($this->rex));
    }

    public function test_a_captain_who_did_not_play_cannot_get_it_back_until_they_are_a_player(): void
    {
        Sanctum::actingAs($this->ana);
        $this->handOver()->assertOk();

        Sanctum::actingAs($this->beto);
        $this->handOver($this->ana->id)->assertStatus(400);
        // Invited is not enough: she has to accept first.
        $this->postJson("/api/v1/teams/{$this->rex->id}/invitations", ['user_id' => $this->ana->id])->assertOk();
        $this->handOver($this->ana->id)->assertStatus(400);

        Sanctum::actingAs($this->ana);
        $this->putJson("/api/v1/user/invitations/{$this->rex->id}")->assertOk();

        Sanctum::actingAs($this->beto);
        $this->handOver($this->ana->id)->assertOk();
    }

    public function test_a_user_who_handed_over_their_teams_can_delete_their_account(): void
    {
        Sanctum::actingAs($this->ana);
        $this->deleteJson('/api/v1/user', ['password' => 'password'])->assertConflict();

        $this->handOver()->assertOk();

        $this->deleteJson('/api/v1/user', ['password' => 'password'])->assertOk();
        $this->assertSame($this->beto->id, $this->captainOf($this->rex));
        $this->assertNotNull(Team::find($this->rex->id));
    }

    // Who it can go to

    public function test_it_only_goes_to_someone_who_plays_on_the_team(): void
    {
        $stranger = User::factory()->create();
        $onAnotherTeam = User::factory()->create();
        Team::factory()->for($this->ana, 'captain')->create()->members()->create(['user_id' => $onAnotherTeam->id]);
        Sanctum::actingAs($this->ana);

        foreach ([$stranger->id, $onAnotherTeam->id, 999999] as $userId) {
            $this->handOver($userId)
                ->assertStatus(400)
                ->assertExactJson(['success' => false, 'error' => ['user_id' => ['Solo puedes ceder el equipo a alguien que juegue en él.']]]);
        }

        $this->assertSame($this->ana->id, $this->captainOf($this->rex));
    }

    public function test_it_does_not_go_to_a_player_who_was_dropped(): void
    {
        $this->rex->members()->where('user_id', $this->beto->id)->firstOrFail()->delete();
        Sanctum::actingAs($this->ana);

        $this->handOver()->assertStatus(400)->assertJsonValidationErrors(['user_id'], 'error');

        $this->assertSame($this->ana->id, $this->captainOf($this->rex));
    }

    public function test_the_captain_cannot_hand_it_to_themselves(): void
    {
        $this->rex->members()->create(['user_id' => $this->ana->id]);
        Sanctum::actingAs($this->ana);

        $this->handOver($this->ana->id)
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => ['user_id' => ['Ya eres el capitán de este equipo.']]]);
    }

    public function test_it_needs_to_say_who_it_goes_to(): void
    {
        Sanctum::actingAs($this->ana);

        $this->putJson("/api/v1/teams/{$this->rex->id}/captain", [])
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => ['user_id' => ['El campo usuario es obligatorio.']]]);
        $this->handOver('beto')
            ->assertStatus(400)
            ->assertJsonPath('error.user_id.0', 'El campo usuario debe ser un número entero.');
        $this->handOver([$this->beto->id])->assertStatus(400)->assertJsonValidationErrors(['user_id'], 'error');

        $this->assertSame($this->ana->id, $this->captainOf($this->rex));
    }

    // Who may

    public function test_handing_a_team_over_requires_authentication(): void
    {
        $this->handOver()->assertUnauthorized();

        $this->assertSame($this->ana->id, $this->captainOf($this->rex));
    }

    public function test_nobody_but_its_captain_hands_a_team_over(): void
    {
        // Not a player who would take it, nor someone the captain trusts elsewhere.
        foreach ([$this->beto, User::factory()->create()] as $user) {
            Sanctum::actingAs($user);

            $this->handOver($this->beto->id)
                ->assertForbidden()
                ->assertExactJson(['success' => false, 'message' => 'Solo el capitán puede ceder el equipo.']);
            // Turned away before what they sent is looked at.
            $this->putJson("/api/v1/teams/{$this->rex->id}/captain", [])->assertForbidden();
        }

        $this->assertSame($this->ana->id, $this->captainOf($this->rex));
    }

    public function test_a_league_owner_does_not_hand_over_the_teams_in_their_tournaments(): void
    {
        $owner = User::factory()->create();
        $tournament = Tournament::factory()->for(League::factory()->for($owner, 'responsible'))->create();
        $tournament->teamEntries()->create(['team_id' => $this->rex->id]);
        Sanctum::actingAs($owner);

        $this->handOver()->assertForbidden();
    }

    public function test_a_team_that_is_gone_cannot_be_handed_over(): void
    {
        Sanctum::actingAs($this->ana);

        $this->putJson('/api/v1/teams/999/captain', ['user_id' => $this->beto->id])
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'No se encontró el equipo.']);

        $this->rex->delete();
        $this->handOver()->assertNotFound();
        $this->assertSame($this->ana->id, Team::withTrashed()->findOrFail($this->rex->id)->captain_user_id);
    }

    // Twice

    public function test_handing_it_over_again_is_no_longer_theirs_to_do(): void
    {
        $carla = User::factory()->create();
        $this->rex->members()->create(['user_id' => $carla->id]);
        Sanctum::actingAs($this->ana);
        $this->handOver()->assertOk();

        // From another phone, to someone else: it already went.
        $this->handOver($carla->id)->assertForbidden();

        $this->assertSame($this->beto->id, $this->captainOf($this->rex));
    }

    public function test_a_retried_hand_over_answers_as_the_first_did(): void
    {
        Sanctum::actingAs($this->ana);
        $headers = ['Idempotency-Key' => 'hand-over-1'];

        $first = $this->handOver(null, null, $headers)->assertOk()->json();

        $this->handOver(null, null, $headers)
            ->assertOk()
            ->assertHeader('Idempotent-Replayed', 'true')
            ->assertExactJson($first);
    }

    // What follows the captain

    public function test_the_new_captain_is_told_of_the_teams_suspended_players(): void
    {
        $carla = User::factory()->create(['name' => 'Carla']);
        $this->rex->members()->create(['user_id' => $carla->id]);
        $tournament = Tournament::factory()->for(League::factory())->create();
        $rival = Team::factory()->create();
        $played = $tournament->fixtures()->create(['round' => 1, 'home_team_id' => $this->rex->id, 'away_team_id' => $rival->id, 'match_date' => '2027-01-16', 'home_score' => 1, 'away_score' => 0]);
        $tournament->fixtures()->create(['round' => 2, 'home_team_id' => $rival->id, 'away_team_id' => $this->rex->id, 'match_date' => '2027-01-23']);
        $played->players()->create(['team_id' => $this->rex->id, 'user_id' => $carla->id, 'red_card' => true]);
        Sanctum::actingAs($this->ana);
        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertJsonCount(1, 'data');

        $this->handOver()->assertOk();

        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertJsonCount(0, 'data');
        Sanctum::actingAs($this->beto);
        $this->getJson('/api/v1/user/suspensions')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.player.name', 'Carla')
            ->assertJsonPath('data.0.own', false);
    }
}
