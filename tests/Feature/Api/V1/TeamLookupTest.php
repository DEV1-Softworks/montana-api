<?php

namespace Tests\Feature\Api\V1;

use App\Models\Team;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TeamLookupTest extends TestCase
{
    use RefreshDatabase;

    public function test_finds_the_teams_someone_captains_by_their_email(): void
    {
        $captain = User::factory()->create(['email' => 'Beto@Example.com']);
        $toros = Team::factory()->for($captain, 'captain')->create(['team_name' => 'Toros']);
        $halcones = Team::factory()->for($captain, 'captain')->create(['team_name' => 'Halcones']);
        Team::factory()->for($captain, 'captain')->create()->delete();
        // Someone else's team, where they only play.
        Team::factory()->create()->members()->create(['user_id' => $captain->id]);
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/lookup', ['email' => 'beto@example.com'])
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => [$halcones->refresh()->toArray(), $toros->refresh()->toArray()],
            ]);
    }

    public function test_someone_who_captains_no_team_gets_an_empty_list(): void
    {
        Sanctum::actingAs(User::factory()->create());
        User::factory()->create(['email' => 'beto@example.com']);

        $this->postJson('/api/v1/teams/lookup', ['email' => 'beto@example.com'])
            ->assertOk()
            ->assertExactJson(['success' => true, 'data' => []]);
    }

    public function test_an_email_nobody_has_returns_404(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/lookup', ['email' => 'nadie@example.com'])
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'No encontramos a nadie con ese correo.']);
    }

    /**
     * @return array<string, array{0: mixed}>
     */
    public static function badEmailProvider(): array
    {
        return ['missing' => [null], 'part of one' => ['beto'], 'a list' => [['beto@example.com']]];
    }

    #[DataProvider('badEmailProvider')]
    public function test_needs_a_whole_email(mixed $email): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams/lookup', ['email' => $email])
            ->assertBadRequest()
            ->assertJsonStructure(['success', 'error' => ['email']]);
    }

    public function test_shares_its_limit_with_looking_up_people(): void
    {
        Sanctum::actingAs(User::factory()->create());

        for ($i = 0; $i < AppServiceProvider::USER_LOOKUPS_PER_MINUTE; $i++) {
            $this->postJson($i % 2 === 0 ? '/api/v1/teams/lookup' : '/api/v1/users/lookup', ['email' => "nadie{$i}@example.com"])
                ->assertNotFound();
        }

        $this->postJson('/api/v1/teams/lookup', ['email' => 'otro@example.com'])
            ->assertTooManyRequests()
            ->assertHeader('Retry-After');
        $this->postJson('/api/v1/users/lookup', ['email' => 'otro@example.com'])->assertTooManyRequests();
    }

    public function test_visitors_are_turned_away(): void
    {
        $this->postJson('/api/v1/teams/lookup', ['email' => 'beto@example.com'])->assertUnauthorized();
    }
}
