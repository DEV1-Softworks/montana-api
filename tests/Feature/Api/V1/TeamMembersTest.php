<?php

namespace Tests\Feature\Api\V1;

use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TeamMembersTest extends TestCase
{
    use RefreshDatabase;

    public function test_list_members_of_a_team(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create();
        $otherTeam = Team::factory()->create();
        TeamMember::create(['team_id' => $team->id, 'user_id' => User::factory()->create()->id]);
        TeamMember::create(['team_id' => $team->id, 'user_id' => User::factory()->create()->id]);
        TeamMember::create(['team_id' => $otherTeam->id, 'user_id' => User::factory()->create()->id]);

        $this->getJson("/api/v1/teams/{$team->id}/members")
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(2, 'members');
    }

    public function test_add_user_to_team(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create();
        $player = User::factory()->create();

        $this->postJson('/api/v1/teams/members/add', ['team_id' => $team->id, 'user_id' => $player->id])
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertDatabaseHas('team_members', ['team_id' => $team->id, 'user_id' => $player->id]);
    }

    public function test_adding_the_same_user_twice_does_not_duplicate_membership(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $payload = ['team_id' => Team::factory()->create()->id, 'user_id' => User::factory()->create()->id];

        $this->postJson('/api/v1/teams/members/add', $payload)->assertOk();
        $this->postJson('/api/v1/teams/members/add', $payload)->assertOk();

        $this->assertDatabaseCount('team_members', 1);
    }

    public function test_cannot_add_unknown_user_or_team(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/members/add', ['team_id' => 999, 'user_id' => 999])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_id', 'user_id'], 'error');
    }

    public function test_cannot_add_user_to_deleted_team(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create();
        $team->delete();

        $this->postJson('/api/v1/teams/members/add', ['team_id' => $team->id, 'user_id' => User::factory()->create()->id])
            ->assertStatus(400)
            ->assertJsonValidationErrors('team_id', 'error');
    }

    public function test_drop_user_from_team(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $member = TeamMember::create([
            'team_id' => Team::factory()->create()->id,
            'user_id' => User::factory()->create()->id,
        ]);

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $member->team_id, 'user_id' => $member->user_id])
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($member);
    }

    public function test_drop_non_member_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/members/drop', ['team_id' => 1, 'user_id' => 1])
            ->assertNotFound()
            ->assertJson(['success' => false]);
    }

    public function test_drop_validates_input(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/members/drop', [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['team_id', 'user_id'], 'error');
    }
}
