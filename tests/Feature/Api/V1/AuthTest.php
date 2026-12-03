<?php

namespace Tests\Feature\Api\V1;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    private function registrationPayload(array $overrides = []): array
    {
        return array_merge([
            'name' => 'Nuevo Jugador',
            'email' => 'new.player@example.com',
            'password' => 'secret-password',
            'c_password' => 'secret-password',
            'device_id' => 'iphone-15',
        ], $overrides);
    }

    public function test_user_can_register_and_receives_a_token(): void
    {
        $response = $this->postJson('/api/v1/register', $this->registrationPayload());

        $response->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonStructure(['success', 'access_token']);

        $user = User::where('email', 'new.player@example.com')->firstOrFail();
        $this->assertTrue(Hash::check('secret-password', $user->password));
        $this->assertDatabaseHas('personal_access_tokens', [
            'tokenable_id' => $user->id,
            'name' => 'iphone-15',
        ]);
    }

    public function test_registration_rejects_disposable_email_addresses(): void
    {
        $response = $this->postJson('/api/v1/register', $this->registrationPayload([
            'email' => 'throwaway@mailinator.com',
        ]));

        $response->assertStatus(400)
            ->assertJson(['success' => false])
            ->assertJsonPath('error.email.0', 'No se permiten correos electrónicos temporales o desechables.');

        $this->assertDatabaseMissing('users', ['email' => 'throwaway@mailinator.com']);
    }

    public function test_registration_rejects_an_email_that_is_already_taken(): void
    {
        User::factory()->create(['email' => 'new.player@example.com']);

        $this->postJson('/api/v1/register', $this->registrationPayload())
            ->assertStatus(400)
            ->assertJsonValidationErrors('email', 'error');
    }

    /**
     * @return array<string, array{0: array<string, mixed>, 1: string}>
     */
    public static function invalidRegistrationProvider(): array
    {
        return [
            'missing name' => [['name' => null], 'name'],
            'invalid email' => [['email' => 'not-an-email'], 'email'],
            'password mismatch' => [['c_password' => 'something-else'], 'c_password'],
            'missing device id' => [['device_id' => null], 'device_id'],
        ];
    }

    #[DataProvider('invalidRegistrationProvider')]
    public function test_registration_validates_input(array $overrides, string $field): void
    {
        $this->postJson('/api/v1/register', $this->registrationPayload($overrides))
            ->assertStatus(400)
            ->assertJsonValidationErrors($field, 'error');
    }

    public function test_user_can_login_with_valid_credentials(): void
    {
        $user = User::factory()->create();

        $response = $this->postJson('/api/v1/login', [
            'email' => $user->email,
            'password' => 'password',
            'device_id' => 'pixel-9',
        ]);

        $response->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonStructure(['access_token']);
    }

    public function test_login_fails_with_wrong_password(): void
    {
        $user = User::factory()->create();

        $this->postJson('/api/v1/login', [
            'email' => $user->email,
            'password' => 'wrong-password',
            'device_id' => 'pixel-9',
        ])->assertUnauthorized()->assertJson(['success' => false]);
    }

    public function test_login_fails_for_unknown_user(): void
    {
        $this->postJson('/api/v1/login', [
            'email' => 'nobody@example.com',
            'password' => 'password',
            'device_id' => 'pixel-9',
        ])->assertUnauthorized()->assertJson(['success' => false]);
    }

    public function test_login_validates_input(): void
    {
        $this->postJson('/api/v1/login', [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['email', 'password', 'device_id'], 'error');
    }

    public function test_logout_revokes_the_current_token(): void
    {
        $user = User::factory()->create();
        $token = $user->createToken('pixel-9')->plainTextToken;

        $this->withToken($token)
            ->postJson('/api/v1/logout')
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertDatabaseCount('personal_access_tokens', 0);
    }

    public function test_protected_routes_require_authentication(): void
    {
        $this->getJson('/api/v1/teams')->assertUnauthorized();
    }

    public function test_protected_routes_return_json_401_even_without_json_accept_header(): void
    {
        $this->get('/api/v1/teams')
            ->assertUnauthorized()
            ->assertHeader('Content-Type', 'application/json');
    }

    public function test_invalid_bearer_token_is_rejected(): void
    {
        $this->withToken('1|not-a-real-token')
            ->getJson('/api/v1/teams')
            ->assertUnauthorized();
    }

    public function test_unauthorized_endpoint_returns_401(): void
    {
        $this->getJson('/api/v1/unauthorized')
            ->assertUnauthorized()
            ->assertJson(['success' => false, 'message' => 'Unauthorized']);
    }

    public function test_unversioned_api_routes_are_not_available(): void
    {
        $this->postJson('/api/login', [])->assertNotFound();
    }
}
