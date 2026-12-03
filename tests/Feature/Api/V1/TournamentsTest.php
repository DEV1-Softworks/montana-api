<?php

namespace Tests\Feature\Api\V1;

use App\Models\League;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TournamentsTest extends TestCase
{
    use RefreshDatabase;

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

        $this->getJson('/api/v1/leagues/999/tournaments')
            ->assertOk()
            ->assertJsonCount(0, 'data');
    }

    public function test_tournaments_require_authentication(): void
    {
        $this->getJson('/api/v1/leagues/1/tournaments')->assertUnauthorized();
    }
}
