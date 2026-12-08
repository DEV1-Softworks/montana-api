<?php

namespace Tests\Feature\Api\V1;

use App\Models\Profile;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TeamMembersTest extends TestCase
{
    use RefreshDatabase;

    private User $captain;

    private Team $team;

    protected function setUp(): void
    {
        parent::setUp();

        $this->captain = User::factory()->create();
        $this->team = Team::factory()->for($this->captain, 'captain')->create();
    }

    private function playerOn(Team $team, ?User $player = null): User
    {
        $player ??= User::factory()->create();
        TeamMember::create(['team_id' => $team->id, 'user_id' => $player->id]);

        return $player;
    }

    private function membership(User $player): ?TeamMember
    {
        return TeamMember::where(['team_id' => $this->team->id, 'user_id' => $player->id])->first();
    }

    // Listing members

    public function test_captain_sees_the_players_with_their_names(): void
    {
        $ana = $this->playerOn($this->team, User::factory()->create(['name' => 'Ana']));
        Profile::factory()->for($ana)->create(['first_name' => 'Ana', 'last_name' => 'López']);
        $beto = $this->playerOn($this->team, User::factory()->create(['name' => 'Beto']));
        $this->playerOn(Team::factory()->create());
        Sanctum::actingAs($this->captain);

        $this->getJson("/api/v1/teams/{$this->team->id}/members")
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(2, 'members')
            ->assertJsonPath('members.0.team_id', $this->team->id)
            ->assertJsonPath('members.0.user_id', $ana->id)
            ->assertJsonPath('members.0.user', [
                'id' => $ana->id,
                'name' => 'Ana',
                'first_name' => 'Ana',
                'last_name' => 'López',
            ])
            ->assertJsonPath('members.1.user', [
                'id' => $beto->id,
                'name' => 'Beto',
                'first_name' => null,
                'last_name' => null,
            ]);
    }

    public function test_players_see_their_teammates(): void
    {
        $player = $this->playerOn($this->team);
        $this->playerOn($this->team);
        Sanctum::actingAs($player);

        $this->getJson("/api/v1/teams/{$this->team->id}/members")
            ->assertOk()
            ->assertJsonCount(2, 'members');
    }

    public function test_teammates_never_see_contact_details(): void
    {
        $player = $this->playerOn($this->team);
        $profile = Profile::factory()->for($player)->create();
        Sanctum::actingAs($this->captain);

        $response = $this->getJson("/api/v1/teams/{$this->team->id}/members")->assertOk();

        $response->assertDontSee($player->email)->assertDontSee($profile->phone);
        $this->assertSame(['id', 'name', 'first_name', 'last_name'], array_keys($response->json('members.0.user')));
    }

    public function test_dropped_players_and_deleted_accounts_are_left_out(): void
    {
        $this->membership($this->playerOn($this->team))?->delete();
        $this->playerOn($this->team)->delete();
        $stays = $this->playerOn($this->team);
        Sanctum::actingAs($this->captain);

        $this->getJson("/api/v1/teams/{$this->team->id}/members")
            ->assertOk()
            ->assertJsonCount(1, 'members')
            ->assertJsonPath('members.0.user_id', $stays->id);
    }

    public function test_other_users_cannot_see_the_members(): void
    {
        $this->playerOn($this->team);
        $outsider = User::factory()->create();
        $this->playerOn(Team::factory()->create(), $outsider);
        Sanctum::actingAs($outsider);

        $this->getJson("/api/v1/teams/{$this->team->id}/members")
            ->assertForbidden()
            ->assertExactJson([
                'success' => false,
                'message' => 'Solo el capitán y los jugadores del equipo pueden ver a sus integrantes.',
            ]);
    }

    public function test_dropped_players_cannot_see_the_members(): void
    {
        $former = $this->playerOn($this->team);
        $this->membership($former)?->delete();
        Sanctum::actingAs($former);

        $this->getJson("/api/v1/teams/{$this->team->id}/members")->assertForbidden();
    }

    public function test_members_of_an_unknown_or_deleted_team_are_not_found(): void
    {
        Sanctum::actingAs($this->captain);
        $this->team->delete();

        $this->getJson("/api/v1/teams/{$this->team->id}/members")
            ->assertNotFound()
            ->assertJson(['success' => false, 'message' => 'No se encontró el equipo.']);
        $this->getJson('/api/v1/teams/999/members')->assertNotFound();
    }

    // Adding players

    public function test_captain_adds_a_player(): void
    {
        Sanctum::actingAs($this->captain);
        $player = User::factory()->create();

        $this->postJson('/api/v1/teams/members/add', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertTrue($this->team->hasMember($player));
    }

    public function test_adding_the_same_player_twice_does_not_duplicate_membership(): void
    {
        Sanctum::actingAs($this->captain);
        $payload = ['team_id' => $this->team->id, 'user_id' => User::factory()->create()->id];

        $this->postJson('/api/v1/teams/members/add', $payload)->assertOk();
        $this->postJson('/api/v1/teams/members/add', $payload)->assertOk();

        $this->assertDatabaseCount('team_members', 1);
    }

    public function test_captain_can_add_a_dropped_player_back(): void
    {
        $player = $this->playerOn($this->team);
        $this->membership($player)?->delete();
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/add', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk();

        $this->assertTrue($this->team->hasMember($player));
    }

    public function test_only_the_captain_adds_players(): void
    {
        $teammate = $this->playerOn($this->team);
        $newcomer = User::factory()->create();

        foreach ([$teammate, $newcomer] as $user) {
            Sanctum::actingAs($user);

            $this->postJson('/api/v1/teams/members/add', ['team_id' => $this->team->id, 'user_id' => $newcomer->id])
                ->assertForbidden()
                ->assertExactJson([
                    'success' => false,
                    'message' => 'Solo el capitán puede agregar jugadores al equipo.',
                ]);
        }

        $this->assertFalse($this->team->hasMember($newcomer));
    }

    public function test_cannot_add_unknown_user_or_team(): void
    {
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/add', ['team_id' => 999, 'user_id' => 999])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_id', 'user_id'], 'error');
    }

    public function test_cannot_add_user_to_deleted_team(): void
    {
        Sanctum::actingAs($this->captain);
        $this->team->delete();

        $this->postJson('/api/v1/teams/members/add', ['team_id' => $this->team->id, 'user_id' => User::factory()->create()->id])
            ->assertStatus(400)
            ->assertJsonValidationErrors('team_id', 'error');
    }

    // Dropping players

    public function test_captain_drops_a_player(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($member);
    }

    public function test_players_can_leave_the_team(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);
        Sanctum::actingAs($player);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk();

        $this->assertSoftDeleted($member);
    }

    public function test_only_the_captain_drops_other_players(): void
    {
        $player = $this->playerOn($this->team);
        $teammate = $this->playerOn($this->team);
        $outsider = User::factory()->create();

        foreach ([$teammate, $outsider] as $user) {
            Sanctum::actingAs($user);

            $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
                ->assertForbidden()
                ->assertExactJson([
                    'success' => false,
                    'message' => 'Solo el capitán puede quitar a otros jugadores del equipo.',
                ]);
        }

        $this->assertTrue($this->team->hasMember($player));
    }

    public function test_dropping_a_player_twice_succeeds_both_times(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Usuario eliminado del equipo correctamente.']);
        $droppedAt = $member->fresh()->deleted_at;
        $this->assertNotNull($droppedAt);

        // Later, from another phone, or sent again without an Idempotency-Key.
        $this->travel(5)->minutes();
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El usuario no estaba en el equipo.']);

        // Still dropped when they were first dropped.
        $this->assertEquals($droppedAt, $member->fresh()->deleted_at);
    }

    public function test_dropping_a_player_who_already_left_succeeds(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);

        Sanctum::actingAs($player);
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk();

        Sanctum::actingAs($this->captain);
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($member);
    }

    public function test_leaving_a_team_already_left_succeeds(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);
        $member->delete();
        Sanctum::actingAs($player);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El usuario no estaba en el equipo.']);
    }

    public function test_dropping_someone_who_never_played_on_the_team_changes_nothing(): void
    {
        $outsider = User::factory()->create();
        $teammate = $this->playerOn($this->team);
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $outsider->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El usuario no estaba en el equipo.']);

        $this->assertTrue($this->team->hasMember($teammate));
        $this->assertDatabaseCount('team_members', 1);
    }

    public function test_only_the_captain_may_drop_others_even_when_they_are_gone(): void
    {
        $player = $this->playerOn($this->team);
        $this->membership($player)->delete();
        Sanctum::actingAs($this->playerOn($this->team));

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertForbidden();
    }

    public function test_drop_from_unknown_team_returns_404(): void
    {
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => 999, 'user_id' => $this->captain->id])
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'No se encontró el equipo.']);
    }

    public function test_players_can_leave_a_deleted_team(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);
        $this->team->delete();
        Sanctum::actingAs($player);

        // Their "leave" waited for signal while the captain deleted the team.
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Usuario eliminado del equipo correctamente.']);
        // From another phone.
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El usuario no estaba en el equipo.']);

        $this->assertSoftDeleted($member);
        $this->assertSoftDeleted($this->team);
    }

    public function test_players_who_left_a_deleted_team_stay_off_it_if_it_comes_back(): void
    {
        $leaving = $this->playerOn($this->team);
        $staying = $this->playerOn($this->team);
        $this->team->delete();

        Sanctum::actingAs($leaving);
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $leaving->id])
            ->assertOk();
        $this->team->restore();

        $this->assertFalse($this->team->hasMember($leaving));
        $this->assertTrue($this->team->hasMember($staying));
    }

    public function test_the_captain_can_still_drop_players_from_a_deleted_team(): void
    {
        $player = $this->playerOn($this->team);
        $member = $this->membership($player);
        $this->team->delete();
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($member);
    }

    public function test_only_the_captain_drops_others_from_a_deleted_team(): void
    {
        $player = $this->playerOn($this->team);
        $teammate = $this->playerOn($this->team);
        $this->team->delete();

        foreach ([$teammate, User::factory()->create()] as $user) {
            Sanctum::actingAs($user);

            $this->postJson('/api/v1/teams/members/drop', ['team_id' => $this->team->id, 'user_id' => $player->id])
                ->assertForbidden();
        }

        $this->assertNotNull($this->membership($player));
    }

    public function test_drop_validates_input(): void
    {
        Sanctum::actingAs($this->captain);

        $this->postJson('/api/v1/teams/members/drop', [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_id', 'user_id'], 'error');
    }
}
