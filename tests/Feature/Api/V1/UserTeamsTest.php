<?php

namespace Tests\Feature\Api\V1;

use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class UserTeamsTest extends TestCase
{
    use RefreshDatabase;

    private function joins(User $player, Team $team): TeamMember
    {
        return TeamMember::create(['team_id' => $team->id, 'user_id' => $player->id]);
    }

    public function test_lists_the_teams_the_user_plays_on_by_name(): void
    {
        $player = Sanctum::actingAs(User::factory()->create());
        $rex = Team::factory()->create(['team_name' => 'Rex']);
        $halcones = Team::factory()->create(['team_name' => 'Halcones']);
        $this->joins($player, $rex);
        $this->joins($player, $halcones);

        $this->getJson('/api/v1/user/teams')
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.id', $halcones->id)
            ->assertJsonPath('data.0.team_name', 'Halcones')
            ->assertJsonPath('data.0.captain_user_id', $halcones->captain_user_id)
            ->assertJsonPath('data.1.id', $rex->id);
    }

    public function test_leaves_out_teams_the_user_does_not_play_on(): void
    {
        $player = Sanctum::actingAs(User::factory()->create());
        $mine = Team::factory()->create();
        $this->joins($player, $mine);
        // Someone else's team, and a team the user only captains.
        $this->joins(User::factory()->create(), Team::factory()->create());
        Team::factory()->for($player, 'captain')->create();

        $this->getJson('/api/v1/user/teams')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $mine->id);
    }

    public function test_leaves_out_teams_the_user_was_dropped_from_or_that_were_deleted(): void
    {
        $player = Sanctum::actingAs(User::factory()->create());
        $this->joins($player, Team::factory()->create())->delete();
        $deleted = Team::factory()->create();
        $this->joins($player, $deleted);
        $deleted->delete();

        $this->getJson('/api/v1/user/teams')
            ->assertOk()
            ->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_lists_a_team_once_even_if_the_user_rejoined_it(): void
    {
        $player = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create();
        $this->joins($player, $team)->delete();
        $this->joins($player, $team);

        $this->getJson('/api/v1/user/teams')
            ->assertOk()
            ->assertJsonCount(1, 'data');
    }

    public function test_requires_a_signed_in_user(): void
    {
        $this->getJson('/api/v1/user/teams')->assertUnauthorized();
    }
}
