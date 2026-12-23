<?php

namespace Tests\Feature\Api\V1;

use App\Enums\LeagueTimezone;
use App\Models\League;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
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

    // Its time zone

    public function test_a_league_that_does_not_say_plays_in_the_centres_time_zone(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', $this->leaguePayload())
            ->assertOk()
            ->assertJsonPath('data.timezone', 'America/Mexico_City');

        $this->getJson('/api/v1/leagues')->assertOk()->assertJsonPath('data.0.timezone', 'America/Mexico_City');
        $this->assertSame(LeagueTimezone::Central, League::sole()->timezone);
    }

    /**
     * @return array<string, array{string}>
     */
    public static function timezones(): array
    {
        return array_combine(
            array_column(LeagueTimezone::cases(), 'name'),
            array_map(fn (LeagueTimezone $timezone): array => [$timezone->value], LeagueTimezone::cases()),
        );
    }

    #[DataProvider('timezones')]
    public function test_a_league_is_created_in_its_time_zone(string $timezone): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', $this->leaguePayload(['timezone' => $timezone]))
            ->assertOk()
            ->assertJsonPath('data.timezone', $timezone);

        $this->assertSame($timezone, League::sole()->timezone->value);
    }

    public function test_the_responsible_user_changes_the_leagues_time_zone(): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        $this->putJson("/api/v1/leagues/{$league->id}", $this->leaguePayload(['timezone' => 'America/Tijuana']))->assertOk();

        $this->assertSame(LeagueTimezone::Northwest, $league->fresh()->timezone);
    }

    public function test_a_league_changed_without_saying_keeps_its_time_zone(): void
    {
        [$league, $responsible] = $this->managedLeague();
        $league->update(['timezone' => LeagueTimezone::Southeast]);
        Sanctum::actingAs($responsible);

        // As an app that doesn't know about time zones yet saves it.
        $this->putJson("/api/v1/leagues/{$league->id}", $this->leaguePayload(['league_name' => 'Liga Caribe']))->assertOk();

        $league->refresh();
        $this->assertSame(['Liga Caribe', LeagueTimezone::Southeast], [$league->league_name, $league->timezone]);
    }

    /**
     * @return array<string, array{mixed}>
     */
    public static function timezonesNotOffered(): array
    {
        return [
            'one outside Mexico' => ['America/Bogota'],
            'a Mexican one that is offered under another name' => ['America/Monterrey'],
            'an offset' => ['-06:00'],
            'in other letters' => ['america/mexico_city'],
            'nothing' => [''],
            'null' => [null],
            'a number' => [6],
            'a list' => [['America/Mexico_City']],
        ];
    }

    #[DataProvider('timezonesNotOffered')]
    public function test_a_time_zone_that_is_not_offered_is_refused(mixed $timezone): void
    {
        [$league, $responsible] = $this->managedLeague();
        Sanctum::actingAs($responsible);

        foreach ([['postJson', '/api/v1/leagues'], ['putJson', "/api/v1/leagues/{$league->id}"]] as [$request, $url]) {
            $this->{$request}($url, $this->leaguePayload(['timezone' => $timezone]))
                ->assertStatus(400)
                ->assertJsonValidationErrors(['timezone'], 'error');
        }

        $this->assertSame(1, League::count());
        $this->assertSame(LeagueTimezone::Central, $league->fresh()->timezone);
    }

    public function test_a_time_zone_that_is_not_offered_is_refused_in_spanish(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/leagues', $this->leaguePayload(['timezone' => 'America/Bogota']))
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => ['timezone' => ['El valor del campo zona horaria no es válido.']]]);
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
