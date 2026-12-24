<?php

namespace Tests\Feature\Api\V1;

use App\Models\Profile;
use App\Models\Team;
use App\Models\TeamInvitation;
use App\Models\TeamMember;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * How someone gets to play on a team: its captain invites them, and they
 * join once they accept.
 */
class TeamInvitationsTest extends TestCase
{
    use RefreshDatabase;

    private User $ana;

    private User $beto;

    private Team $rex;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ana = User::factory()->create(['name' => 'Ana']);
        $this->beto = User::factory()->create(['name' => 'beto99']);
        Profile::factory()->for($this->beto)->create(['first_name' => 'Beto', 'last_name' => 'Ruiz']);
        $this->rex = Team::factory()->for($this->ana, 'captain')->create(['team_name' => 'Team Rex', 'sport' => 1]);
    }

    private function invite(?User $player = null, ?Team $team = null): TestResponse
    {
        return $this->postJson('/api/v1/teams/'.($team ?? $this->rex)->id.'/invitations', ['user_id' => ($player ?? $this->beto)->id]);
    }

    /** An invitation of Team Rex waiting for the player's answer. */
    private function invited(?User $player = null, ?Team $team = null): TeamInvitation
    {
        return TeamInvitation::create(['team_id' => ($team ?? $this->rex)->id, 'user_id' => ($player ?? $this->beto)->id]);
    }

    private function playerOn(Team $team, User $player): void
    {
        TeamMember::create(['team_id' => $team->id, 'user_id' => $player->id]);
    }

    private function teamUrl(string $rest = ''): string
    {
        return "/api/v1/teams/{$this->rex->id}/invitations{$rest}";
    }

    private function mine(string $rest = ''): string
    {
        return "/api/v1/user/invitations{$rest}";
    }

    // The captain invites

    public function test_the_captain_invites_a_player_who_does_not_join_yet(): void
    {
        Sanctum::actingAs($this->ana);

        $response = $this->invite()->assertOk();

        $invitation = TeamInvitation::sole();
        $response->assertExactJson([
            'success' => true,
            'message' => 'Invitación enviada. Se unirá al equipo cuando la acepte.',
            'data' => [
                'id' => $invitation->id,
                'team_id' => $this->rex->id,
                'user_id' => $this->beto->id,
                'created_at' => $invitation->created_at->toJSON(),
                // Names only: never the email or the rest of the profile.
                'user' => ['id' => $this->beto->id, 'name' => 'beto99', 'first_name' => 'Beto', 'last_name' => 'Ruiz'],
            ],
        ]);
        $this->assertFalse($this->rex->hasMember($this->beto));
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertOk()->assertJsonCount(0, 'members');

        // Nothing of the team is his yet.
        Sanctum::actingAs($this->beto);
        $this->getJson('/api/v1/user/teams')->assertOk()->assertJsonCount(0, 'data');
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertForbidden();
    }

    public function test_inviting_twice_is_still_one_invitation(): void
    {
        Sanctum::actingAs($this->ana);

        $first = $this->invite()->assertOk()->json('data.id');
        $this->invite()->assertOk()->assertJsonPath('data.id', $first);

        $this->assertDatabaseCount('team_invitations', 1);
    }

    public function test_someone_who_already_plays_on_it_is_left_as_they_are(): void
    {
        $this->playerOn($this->rex, $this->beto);
        Sanctum::actingAs($this->ana);

        $this->invite()->assertOk()->assertExactJson(['success' => true, 'message' => 'Ya juega en el equipo.', 'data' => null]);

        $this->assertDatabaseCount('team_invitations', 0);
        $this->assertDatabaseCount('team_members', 1);
    }

    public function test_a_captain_who_invites_themselves_joins_at_once(): void
    {
        Sanctum::actingAs($this->ana);

        $this->invite($this->ana)->assertOk()->assertExactJson(['success' => true, 'message' => 'Ya juegas en el equipo.', 'data' => null]);
        $this->invite($this->ana)->assertOk();

        $this->assertTrue($this->rex->hasMember($this->ana));
        $this->assertDatabaseCount('team_members', 1);
        $this->assertDatabaseCount('team_invitations', 0);
    }

    public function test_a_dropped_player_is_invited_again_like_anyone(): void
    {
        $this->playerOn($this->rex, $this->beto);
        TeamMember::where('user_id', $this->beto->id)->delete();
        Sanctum::actingAs($this->ana);

        $this->invite()->assertOk()->assertJsonPath('data.user_id', $this->beto->id);

        $this->assertFalse($this->rex->hasMember($this->beto));
    }

    public function test_only_the_captain_invites(): void
    {
        $carla = User::factory()->create();
        $this->playerOn($this->rex, $this->beto);

        foreach ([$this->beto, $carla] as $user) {
            Sanctum::actingAs($user);

            // Before the input is looked at.
            $this->postJson($this->teamUrl(), [])
                ->assertForbidden()
                ->assertExactJson(['success' => false, 'message' => 'Solo el capitán puede invitar jugadores al equipo.']);
            $this->invite($carla)->assertForbidden();
        }

        $this->assertDatabaseCount('team_invitations', 0);
    }

    public function test_the_player_must_exist(): void
    {
        Sanctum::actingAs($this->ana);

        $this->postJson($this->teamUrl(), ['user_id' => 999])->assertStatus(400)->assertJsonValidationErrors('user_id', 'error');
        $this->postJson($this->teamUrl(), [])->assertStatus(400)->assertJsonValidationErrors('user_id', 'error');
        $this->postJson($this->teamUrl(), ['user_id' => 'beto'])->assertStatus(400)->assertJsonValidationErrors('user_id', 'error');
    }

    public function test_an_unknown_or_deleted_team_invites_nobody(): void
    {
        Sanctum::actingAs($this->ana);

        $this->postJson('/api/v1/teams/999/invitations', ['user_id' => $this->beto->id])
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'No se encontró el equipo.']);

        $this->rex->delete();
        $this->invite()->assertNotFound();
        $this->getJson($this->teamUrl())->assertNotFound();
        $this->deleteJson($this->teamUrl("/{$this->beto->id}"))->assertNotFound();

        $this->assertDatabaseCount('team_invitations', 0);
    }

    public function test_inviting_requires_authentication(): void
    {
        $this->invite()->assertStatus(401);
        $this->getJson($this->teamUrl())->assertStatus(401);
        $this->deleteJson($this->teamUrl("/{$this->beto->id}"))->assertStatus(401);
        $this->getJson($this->mine())->assertStatus(401);
        $this->putJson($this->mine("/{$this->rex->id}"))->assertStatus(401);
        $this->deleteJson($this->mine("/{$this->rex->id}"))->assertStatus(401);
    }

    public function test_a_retried_invitation_answers_as_the_first_did(): void
    {
        Sanctum::actingAs($this->ana);
        $headers = ['Idempotency-Key' => 'invite-1'];

        $first = $this->postJson($this->teamUrl(), ['user_id' => $this->beto->id], $headers)->assertOk()->json();

        $this->postJson($this->teamUrl(), ['user_id' => $this->beto->id], $headers)
            ->assertOk()
            ->assertHeader('Idempotent-Replayed', 'true')
            ->assertExactJson($first);
        $this->assertDatabaseCount('team_invitations', 1);
    }

    public function test_invitations_are_limited(): void
    {
        Sanctum::actingAs($this->ana);

        for ($i = 0; $i < AppServiceProvider::TEAM_INVITATIONS_PER_MINUTE; $i++) {
            $this->invite(User::factory()->create())->assertOk();
        }

        $this->invite()
            ->assertStatus(429)
            ->assertExactJson(['success' => false, 'message' => 'Enviaste demasiadas invitaciones. Espera un minuto e inténtalo de nuevo.']);
        $this->assertDatabaseCount('team_invitations', AppServiceProvider::TEAM_INVITATIONS_PER_MINUTE);

        // The rest of what a captain does goes on, and so does everyone else.
        $this->getJson($this->teamUrl())->assertOk();
        $other = User::factory()->create();
        Sanctum::actingAs($other);
        $this->invite($this->beto, Team::factory()->for($other, 'captain')->create())->assertOk();
    }

    // The captain's list

    public function test_the_captain_sees_who_has_not_answered(): void
    {
        $carla = User::factory()->create(['name' => 'Carla']);
        $first = $this->invited($this->beto);
        $second = $this->invited($carla);
        $this->invited($carla, Team::factory()->create());
        Sanctum::actingAs($this->ana);

        $this->getJson($this->teamUrl())
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => [
                    [
                        'id' => $first->id,
                        'team_id' => $this->rex->id,
                        'user_id' => $this->beto->id,
                        'created_at' => $first->created_at->toJSON(),
                        'user' => ['id' => $this->beto->id, 'name' => 'beto99', 'first_name' => 'Beto', 'last_name' => 'Ruiz'],
                    ],
                    [
                        'id' => $second->id,
                        'team_id' => $this->rex->id,
                        'user_id' => $carla->id,
                        'created_at' => $second->created_at->toJSON(),
                        'user' => ['id' => $carla->id, 'name' => 'Carla', 'first_name' => null, 'last_name' => null],
                    ],
                ],
            ]);
    }

    public function test_only_the_captain_sees_the_teams_invitations(): void
    {
        $carla = User::factory()->create();
        $this->playerOn($this->rex, $carla);
        $this->invited();

        // Not its players, not the one invited, not anyone else.
        foreach ([$carla, $this->beto, User::factory()->create()] as $user) {
            Sanctum::actingAs($user);

            $this->getJson($this->teamUrl())->assertForbidden();
        }
    }

    // The captain takes one back

    public function test_the_captain_takes_an_invitation_back(): void
    {
        $this->invited();
        $this->invited(User::factory()->create());
        Sanctum::actingAs($this->ana);

        $this->deleteJson($this->teamUrl("/{$this->beto->id}"))
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Invitación cancelada.']);

        $this->assertDatabaseMissing('team_invitations', ['user_id' => $this->beto->id]);
        $this->assertDatabaseCount('team_invitations', 1);

        Sanctum::actingAs($this->beto);
        $this->getJson($this->mine())->assertOk()->assertJsonCount(0, 'data');
        $this->putJson($this->mine("/{$this->rex->id}"))->assertNotFound();
        $this->assertFalse($this->rex->hasMember($this->beto));
    }

    public function test_taking_back_one_that_is_not_there_is_not_an_error(): void
    {
        $this->playerOn($this->rex, $this->beto);
        Sanctum::actingAs($this->ana);

        $this->deleteJson($this->teamUrl("/{$this->beto->id}"))
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'No había una invitación pendiente.']);
        $this->deleteJson($this->teamUrl('/999'))->assertOk();

        // Whoever accepted stays on the team: that is what dropping is for.
        $this->assertTrue($this->rex->hasMember($this->beto));
    }

    public function test_only_the_captain_takes_invitations_back(): void
    {
        $this->invited();

        foreach ([$this->beto, User::factory()->create()] as $user) {
            Sanctum::actingAs($user);

            $this->deleteJson($this->teamUrl("/{$this->beto->id}"))
                ->assertForbidden()
                ->assertExactJson(['success' => false, 'message' => 'Solo el capitán puede invitar jugadores al equipo.']);
        }

        $this->assertDatabaseCount('team_invitations', 1);
    }

    // The player's list

    public function test_the_player_sees_their_invitations_the_newest_first(): void
    {
        $halcones = Team::factory()->for(User::factory()->create(['name' => 'Dana']), 'captain')->create(['team_name' => 'Halcones', 'sport' => 2]);
        $first = $this->invited();
        $second = $this->invited($this->beto, $halcones);
        $this->invited(User::factory()->create());
        Profile::factory()->for($this->ana)->create(['first_name' => 'Ana', 'last_name' => 'López']);
        Sanctum::actingAs($this->beto);

        $this->getJson($this->mine())
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => [
                    [
                        'id' => $second->id,
                        'team_id' => $halcones->id,
                        'created_at' => $second->created_at->toJSON(),
                        'team' => [
                            'id' => $halcones->id,
                            'team_name' => 'Halcones',
                            'sport' => 2,
                            'branch' => null,
                            'team_logo' => $halcones->team_logo,
                            'foundation_date' => $halcones->foundation_date,
                        ],
                        'captain' => ['id' => $halcones->captain_user_id, 'name' => 'Dana', 'first_name' => null, 'last_name' => null],
                    ],
                    [
                        'id' => $first->id,
                        'team_id' => $this->rex->id,
                        'created_at' => $first->created_at->toJSON(),
                        'team' => [
                            'id' => $this->rex->id,
                            'team_name' => 'Team Rex',
                            'sport' => 1,
                            'branch' => null,
                            'team_logo' => $this->rex->team_logo,
                            'foundation_date' => $this->rex->foundation_date,
                        ],
                        'captain' => ['id' => $this->ana->id, 'name' => 'Ana', 'first_name' => 'Ana', 'last_name' => 'López'],
                    ],
                ],
            ]);
    }

    public function test_someone_without_invitations_gets_an_empty_list(): void
    {
        Sanctum::actingAs($this->beto);

        $this->getJson($this->mine())->assertOk()->assertExactJson(['success' => true, 'data' => []]);
    }

    // The player answers

    public function test_the_player_accepts_and_plays_on_the_team(): void
    {
        $this->invited();
        Sanctum::actingAs($this->beto);

        $this->putJson($this->mine("/{$this->rex->id}"))
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('message', 'Ya juegas en Team Rex.')
            ->assertJsonPath('data.id', $this->rex->id)
            ->assertJsonPath('data.team_name', 'Team Rex');

        $this->assertTrue($this->rex->hasMember($this->beto));
        $this->assertDatabaseCount('team_invitations', 0);
        $this->getJson($this->mine())->assertOk()->assertJsonCount(0, 'data');
        $this->getJson('/api/v1/user/teams')->assertOk()->assertJsonPath('data.0.id', $this->rex->id);
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertOk()->assertJsonPath('members.0.user_id', $this->beto->id);

        // The captain sees him among the players, and no longer waiting.
        Sanctum::actingAs($this->ana);
        $this->getJson($this->teamUrl())->assertOk()->assertJsonCount(0, 'data');
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertOk()->assertJsonCount(1, 'members');
    }

    public function test_accepting_again_from_another_phone_is_not_an_error(): void
    {
        $this->invited();
        Sanctum::actingAs($this->beto);

        $this->putJson($this->mine("/{$this->rex->id}"))->assertOk();
        $this->putJson($this->mine("/{$this->rex->id}"))->assertOk()->assertJsonPath('message', 'Ya juegas en Team Rex.');

        $this->assertDatabaseCount('team_members', 1);
    }

    public function test_a_player_who_was_dropped_before_comes_back_by_accepting(): void
    {
        $this->playerOn($this->rex, $this->beto);
        TeamMember::where('user_id', $this->beto->id)->delete();
        $this->invited();
        Sanctum::actingAs($this->beto);

        $this->putJson($this->mine("/{$this->rex->id}"))->assertOk();

        $this->assertTrue($this->rex->hasMember($this->beto));
        $this->getJson("/api/v1/teams/{$this->rex->id}/members")->assertOk()->assertJsonCount(1, 'members');
    }

    public function test_nobody_joins_without_an_invitation(): void
    {
        $halcones = Team::factory()->create();
        $this->invited($this->beto, $halcones);
        $this->invited(User::factory()->create());
        Sanctum::actingAs($this->beto);

        // Not a team that didn't invite him, though it invited someone else.
        $this->putJson($this->mine("/{$this->rex->id}"))
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'La invitación ya no está disponible.']);
        $this->putJson($this->mine('/999'))->assertNotFound();

        $this->assertFalse($this->rex->hasMember($this->beto));
        $this->assertDatabaseCount('team_members', 0);
        $this->assertDatabaseCount('team_invitations', 2);
    }

    public function test_the_player_declines_and_does_not_join(): void
    {
        $this->invited();
        Sanctum::actingAs($this->beto);

        $this->deleteJson($this->mine("/{$this->rex->id}"))
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Invitación rechazada.']);

        $this->assertDatabaseCount('team_invitations', 0);
        $this->assertFalse($this->rex->hasMember($this->beto));
        $this->getJson($this->mine())->assertOk()->assertJsonCount(0, 'data');
        // Declining again, or one that never was, is not an error.
        $this->deleteJson($this->mine("/{$this->rex->id}"))->assertOk();
        $this->deleteJson($this->mine('/999'))->assertOk();

        // The captain just stops seeing it waiting, and may invite again.
        Sanctum::actingAs($this->ana);
        $this->getJson($this->teamUrl())->assertOk()->assertJsonCount(0, 'data');
        $this->invite()->assertOk()->assertJsonPath('data.user_id', $this->beto->id);
    }

    public function test_declining_does_not_take_a_player_off_the_team(): void
    {
        $this->playerOn($this->rex, $this->beto);
        Sanctum::actingAs($this->beto);

        $this->deleteJson($this->mine("/{$this->rex->id}"))->assertOk();

        $this->assertTrue($this->rex->hasMember($this->beto));
    }

    public function test_each_player_answers_only_their_own(): void
    {
        $carla = User::factory()->create();
        $this->invited($carla);
        Sanctum::actingAs($this->beto);

        $this->putJson($this->mine("/{$this->rex->id}"))->assertNotFound();
        $this->deleteJson($this->mine("/{$this->rex->id}"))->assertOk();

        $this->assertDatabaseHas('team_invitations', ['user_id' => $carla->id]);
        $this->assertFalse($this->rex->hasMember($carla));
    }

    // What takes invitations with it

    public function test_deleting_the_team_takes_its_invitations(): void
    {
        $halcones = Team::factory()->create();
        $this->invited();
        $kept = $this->invited($this->beto, $halcones);
        Sanctum::actingAs($this->ana);

        $this->deleteJson("/api/v1/teams/{$this->rex->id}")->assertOk();

        $this->assertSame([$kept->id], TeamInvitation::pluck('id')->all());
        Sanctum::actingAs($this->beto);
        $this->getJson($this->mine())->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.team_id', $halcones->id);
        $this->putJson($this->mine("/{$this->rex->id}"))->assertNotFound();
    }

    public function test_handing_the_team_over_leaves_them_to_the_new_captain(): void
    {
        $carla = User::factory()->create();
        $this->playerOn($this->rex, $carla);
        $this->invited();
        Sanctum::actingAs($this->ana);
        $this->putJson("/api/v1/teams/{$this->rex->id}/captain", ['user_id' => $carla->id])->assertOk();

        $this->getJson($this->teamUrl())->assertForbidden();

        Sanctum::actingAs($carla);
        $this->getJson($this->teamUrl())->assertOk()->assertJsonCount(1, 'data');

        Sanctum::actingAs($this->beto);
        $this->getJson($this->mine())->assertOk()->assertJsonPath('data.0.captain.id', $carla->id);
        $this->putJson($this->mine("/{$this->rex->id}"))->assertOk();
    }

    public function test_deleting_the_account_takes_the_invitations_it_had(): void
    {
        $this->beto->forceFill(['password' => 'secreto-de-beto'])->save();
        $this->invited();
        $kept = $this->invited(User::factory()->create());
        Sanctum::actingAs($this->beto);

        $this->deleteJson('/api/v1/user', ['password' => 'secreto-de-beto'])->assertOk();

        $this->assertSame([$kept->id], TeamInvitation::pluck('id')->all());
        Sanctum::actingAs($this->ana);
        $this->getJson($this->teamUrl())->assertOk()->assertJsonCount(1, 'data');
    }
}
