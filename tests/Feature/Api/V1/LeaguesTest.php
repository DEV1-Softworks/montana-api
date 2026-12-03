<?php

namespace Tests\Feature\Api\V1;

use App\Models\League;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class LeaguesTest extends TestCase
{
    use RefreshDatabase;

    private function leaguePayload(array $overrides = []): array
    {
        return array_merge([
            'responsible_user_id' => User::factory()->create()->id,
            'league_name' => 'Liga Montana',
            'address' => 'Av. Reforma 222, CDMX',
            'latitude' => 19.4326,
            'longitude' => -99.1332,
        ], $overrides);
    }

    public function test_list_leagues(): void
    {
        Sanctum::actingAs(User::factory()->create());
        League::factory()->count(3)->create();

        $this->getJson('/api/v1/leagues')
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(3, 'data');
    }

    public function test_create_league(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', $this->leaguePayload())
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertDatabaseHas('leagues', [
            'league_name' => 'Liga Montana',
            'address' => 'Av. Reforma 222, CDMX',
        ]);
    }

    public function test_create_league_validates_input(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', ['latitude' => 120])
            ->assertStatus(400)
            ->assertJsonValidationErrors(
                ['responsible_user_id', 'league_name', 'address', 'latitude', 'longitude'],
                'error'
            );
    }

    public function test_update_league(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->create();

        $this->putJson("/api/v1/leagues/{$league->id}", $this->leaguePayload(['league_name' => 'Liga Renombrada']))
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSame('Liga Renombrada', $league->fresh()->league_name);
    }

    public function test_update_league_validates_input(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->create();

        $this->putJson("/api/v1/leagues/{$league->id}", [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['league_name'], 'error');
    }

    public function test_update_unknown_league_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->putJson('/api/v1/leagues/999', $this->leaguePayload())
            ->assertNotFound()
            ->assertJson(['success' => false]);
    }

    public function test_delete_league(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->create();

        $this->deleteJson("/api/v1/leagues/{$league->id}")
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($league);
    }

    public function test_delete_unknown_league_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->deleteJson('/api/v1/leagues/999')->assertNotFound();
    }
}
