<?php

namespace Tests\Feature\Api\V1;

use App\Models\Profile;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class UserLookupTest extends TestCase
{
    use RefreshDatabase;

    private function lookUp(mixed $email): TestResponse
    {
        return $this->postJson('/api/v1/users/lookup', ['email' => $email]);
    }

    public function test_finds_someone_by_email_and_shares_only_their_names(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $beto = User::factory()->create(['name' => 'beto99', 'email' => 'beto@example.com']);
        Profile::factory()->for($beto)->create([
            'first_name' => 'Beto',
            'last_name' => 'Ruiz',
            'phone' => '5555555555',
        ]);

        $this->lookUp('beto@example.com')
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => ['id' => $beto->id, 'name' => 'beto99', 'first_name' => 'Beto', 'last_name' => 'Ruiz'],
            ]);
    }

    public function test_finds_someone_who_has_no_profile_yet(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $beto = User::factory()->create(['name' => 'beto99', 'email' => 'beto@example.com']);

        $this->lookUp('beto@example.com')
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => ['id' => $beto->id, 'name' => 'beto99', 'first_name' => null, 'last_name' => null],
            ]);
    }

    public function test_ignores_upper_and_lower_case(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $beto = User::factory()->create(['email' => 'Beto.Ruiz@Example.com']);

        $this->lookUp('beto.ruiz@EXAMPLE.COM')
            ->assertOk()
            ->assertJsonPath('data.id', $beto->id);
    }

    public function test_ignores_spaces_around_the_email(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $beto = User::factory()->create(['email' => 'beto@example.com']);

        $this->lookUp('  beto@example.com ')
            ->assertOk()
            ->assertJsonPath('data.id', $beto->id);
    }

    public function test_only_finds_the_whole_email(): void
    {
        Sanctum::actingAs(User::factory()->create());
        User::factory()->create(['email' => 'beto@example.com']);

        $this->lookUp('eto@example.com')->assertNotFound();
        $this->lookUp('%@example.com')->assertNotFound();
    }

    public function test_answers_404_when_nobody_has_that_email(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->lookUp('nadie@example.com')
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'No encontramos a nadie con ese correo.']);
    }

    public function test_requires_a_valid_email(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/users/lookup', [])
            ->assertStatus(400)
            ->assertJson(['success' => false])
            ->assertJsonStructure(['error' => ['email']]);

        $this->lookUp('beto')
            ->assertStatus(400)
            ->assertJsonStructure(['error' => ['email']]);

        $this->lookUp(['beto@example.com'])
            ->assertStatus(400)
            ->assertJsonStructure(['error' => ['email']]);
    }

    public function test_limits_how_many_lookups_each_user_makes(): void
    {
        $ana = User::factory()->create();
        Sanctum::actingAs($ana);

        for ($i = 0; $i < AppServiceProvider::USER_LOOKUPS_PER_MINUTE; $i++) {
            $this->lookUp("nadie{$i}@example.com")->assertNotFound();
        }

        $this->lookUp('otro@example.com')
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertExactJson([
                'success' => false,
                'message' => 'Hiciste demasiadas búsquedas. Espera un minuto e inténtalo de nuevo.',
            ]);

        // Each user has their own allowance.
        Sanctum::actingAs(User::factory()->create());

        $this->lookUp('otro@example.com')->assertNotFound();

        // And it comes back after a minute.
        $this->travel(61)->seconds();
        Sanctum::actingAs($ana);

        $this->lookUp('otro@example.com')->assertNotFound();
    }

    public function test_requires_a_signed_in_user(): void
    {
        $this->lookUp('beto@example.com')->assertUnauthorized();
    }
}
