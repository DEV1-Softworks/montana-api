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
            'league_name' => 'Liga Montana',
            'address' => 'Av. Reforma 222, CDMX',
            'latitude' => 19.4326,
            'longitude' => -99.1332,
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

    public function test_list_leagues(): void
    {
        Sanctum::actingAs(User::factory()->create());
        League::factory()->count(3)->create();

        $this->getJson('/api/v1/leagues')
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonCount(3, 'data');
    }

    // Creating

    public function test_create_league(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', $this->leaguePayload())
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertDatabaseHas('leagues', [
            'league_name' => 'Liga Montana',
            'address' => 'Av. Reforma 222, CDMX',
            'responsible_user_id' => $user->id,
        ]);
    }

    public function test_creating_a_league_answers_with_it_as_the_list_does(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        $created = $this->postJson('/api/v1/leagues', $this->leaguePayload())
            ->assertOk()
            ->assertJsonPath('message', 'Liga creada correctamente')
            ->assertJsonPath('data.responsible_user_id', $user->id)
            ->assertJsonPath('data.latitude', '19.4326')
            ->assertJsonPath('data.longitude', '-99.1332')
            ->json('data');

        $this->getJson('/api/v1/leagues')->assertOk()->assertJsonPath('data', [$created]);
    }

    public function test_a_league_cannot_be_created_in_someone_elses_name(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $someoneElse = User::factory()->create();

        $this->postJson('/api/v1/leagues', $this->leaguePayload(['responsible_user_id' => $someoneElse->id]))
            ->assertOk();

        $this->assertSame($user->id, League::sole()->responsible_user_id);
    }

    public function test_create_league_validates_input(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', ['latitude' => 120])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['league_name', 'address', 'latitude', 'longitude'], 'error')
            ->assertJsonMissingValidationErrors(['responsible_user_id'], 'error');
    }

    // Updating

    public function test_the_responsible_user_updates_the_league(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/leagues/{$league->id}", $this->leaguePayload(['league_name' => 'Liga Renombrada']))
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSame('Liga Renombrada', $league->fresh()->league_name);
    }

    public function test_nobody_else_updates_the_league(): void
    {
        [$league] = $this->managedLeague();
        Sanctum::actingAs(User::factory()->create());

        $this->putJson("/api/v1/leagues/{$league->id}", $this->leaguePayload(['league_name' => 'Liga Robada']))
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede modificarla.']);

        $this->assertSame($league->league_name, $league->fresh()->league_name);
    }

    public function test_others_are_turned_away_before_their_input_is_checked(): void
    {
        [$league] = $this->managedLeague();
        Sanctum::actingAs(User::factory()->create());

        $this->putJson("/api/v1/leagues/{$league->id}", [])->assertForbidden();
    }

    public function test_updating_never_changes_who_is_responsible(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/leagues/{$league->id}", $this->leaguePayload([
            'responsible_user_id' => User::factory()->create()->id,
        ]))->assertOk();

        $this->assertSame($responsible->id, $league->fresh()->responsible_user_id);
    }

    public function test_update_league_validates_input(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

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

    // Deleting

    public function test_the_responsible_user_deletes_the_league(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->deleteJson("/api/v1/leagues/{$league->id}")
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertSoftDeleted($league);
    }

    public function test_nobody_else_deletes_the_league(): void
    {
        [$league] = $this->managedLeague();
        Sanctum::actingAs(User::factory()->create());

        $this->deleteJson("/api/v1/leagues/{$league->id}")
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede eliminarla.']);

        $this->assertNotSoftDeleted($league);
    }

    public function test_delete_unknown_league_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->deleteJson('/api/v1/leagues/999')->assertNotFound();
    }
}
