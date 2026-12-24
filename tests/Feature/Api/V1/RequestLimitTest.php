<?php

namespace Tests\Feature\Api\V1;

use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * The limit every API route shares: one allowance for each signed-in user,
 * and a smaller one for each IP address without a session.
 */
class RequestLimitTest extends TestCase
{
    use RefreshDatabase;

    private const TOO_MANY = [
        'success' => false,
        'message' => 'Hiciste demasiadas solicitudes. Espera un minuto e inténtalo de nuevo.',
    ];

    /** A request that needs a session. */
    private function asUser(string $ip = '127.0.0.1'): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => $ip])->getJson('/api/v1/user');
    }

    /** A request that needs none, and has no limit of its own. */
    private function asGuest(string $ip = '127.0.0.1'): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => $ip])->getJson('/api/v1/unauthorized');
    }

    public function test_a_signed_in_user_gets_more_requests_than_a_guest(): void
    {
        $this->assertGreaterThan(
            AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE,
            AppServiceProvider::API_REQUESTS_PER_MINUTE,
        );

        $this->asGuest()
            ->assertUnauthorized()
            ->assertHeader('X-RateLimit-Limit', AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE)
            ->assertHeader('X-RateLimit-Remaining', AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE - 1);

        Sanctum::actingAs(User::factory()->create());

        $this->asUser()
            ->assertOk()
            ->assertHeader('X-RateLimit-Limit', AppServiceProvider::API_REQUESTS_PER_MINUTE)
            ->assertHeader('X-RateLimit-Remaining', AppServiceProvider::API_REQUESTS_PER_MINUTE - 1);
    }

    public function test_limits_how_many_requests_each_signed_in_user_makes(): void
    {
        $ana = User::factory()->create();
        Sanctum::actingAs($ana);

        for ($i = 0; $i < AppServiceProvider::API_REQUESTS_PER_MINUTE; $i++) {
            $this->asUser()->assertOk();
        }

        $this->asUser()
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertExactJson(self::TOO_MANY);

        // From another address too: it is theirs, not their phone's.
        $this->asUser('10.0.0.2')->assertTooManyRequests();

        // Each user has their own allowance, even from that same address.
        Sanctum::actingAs(User::factory()->create());

        $this->asUser()->assertOk();

        // And it comes back after a minute.
        $this->travel(61)->seconds();
        Sanctum::actingAs($ana);

        $this->asUser()->assertOk();
    }

    public function test_limits_how_many_requests_come_from_an_address_without_a_session(): void
    {
        for ($i = 0; $i < AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE; $i++) {
            $this->asGuest()->assertUnauthorized();
        }

        $this->asGuest()
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertExactJson(self::TOO_MANY);

        // Other addresses are not held back.
        $this->asGuest('10.0.0.2')->assertUnauthorized();

        // And it comes back after a minute.
        $this->travel(61)->seconds();

        $this->asGuest()->assertUnauthorized();
    }

    public function test_someone_signed_in_is_not_held_back_by_guests_at_their_address(): void
    {
        for ($i = 0; $i <= AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE; $i++) {
            $this->asGuest();
        }

        $this->asGuest()->assertTooManyRequests();

        Sanctum::actingAs(User::factory()->create());

        $this->asUser()->assertOk();
    }

    public function test_a_request_turned_down_for_lack_of_a_session_is_not_counted(): void
    {
        for ($i = 0; $i <= AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE; $i++) {
            $this->asUser()->assertUnauthorized()->assertHeaderMissing('X-RateLimit-Limit');
        }

        $this->asGuest()
            ->assertUnauthorized()
            ->assertHeader('X-RateLimit-Remaining', AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE - 1);
    }

    public function test_a_user_and_an_address_that_look_alike_do_not_share_an_allowance(): void
    {
        // The user's id is all that tells them apart from an address.
        $ana = User::factory()->create();

        for ($i = 0; $i < AppServiceProvider::GUEST_API_REQUESTS_PER_MINUTE; $i++) {
            $this->asGuest((string) $ana->id);
        }

        $this->asGuest((string) $ana->id)->assertTooManyRequests();

        Sanctum::actingAs($ana);

        $this->asUser()
            ->assertOk()
            ->assertHeader('X-RateLimit-Remaining', AppServiceProvider::API_REQUESTS_PER_MINUTE - 1);
    }

    public function test_the_smaller_limits_still_apply_to_signed_in_users(): void
    {
        Sanctum::actingAs(User::factory()->create());

        for ($i = 0; $i < AppServiceProvider::USER_LOOKUPS_PER_MINUTE; $i++) {
            $this->postJson('/api/v1/users/lookup', ['email' => "nadie{$i}@example.com"])->assertNotFound();
        }

        $this->postJson('/api/v1/users/lookup', ['email' => 'otro@example.com'])
            ->assertTooManyRequests()
            ->assertJsonPath('message', 'Hiciste demasiadas búsquedas. Espera un minuto e inténtalo de nuevo.');

        // The rest of the API still answers.
        $this->asUser()->assertOk();
    }
}
