<?php

namespace Tests\Feature\Api\V1;

use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Testing\TestResponse;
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
            'missing password' => [['password' => null], 'password'],
            'password not text' => [['password' => ['secret-password']], 'password'],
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

    public function test_registration_needs_a_password_of_at_least_eight_characters(): void
    {
        $this->assertSame(8, User::MIN_PASSWORD_LENGTH);

        $this->postJson('/api/v1/register', $this->registrationPayload([
            'password' => 'seven77',
            'c_password' => 'seven77',
        ]))
            ->assertStatus(400)
            ->assertJsonPath('error.password', ['La contraseña debe tener al menos 8 caracteres.']);

        $this->assertDatabaseMissing('users', ['email' => 'new.player@example.com']);

        $this->postJson('/api/v1/register', $this->registrationPayload([
            'password' => 'eight888',
            'c_password' => 'eight888',
        ]))->assertOk();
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

        $this->postJson('/api/v1/login', [
            'email' => ['ana@example.com'],
            'password' => 'password',
            'device_id' => 'pixel-9',
        ])->assertStatus(400)->assertJsonValidationErrors('email', 'error');
    }

    public function test_a_short_password_from_before_the_minimum_still_signs_in(): void
    {
        $user = User::factory()->create(['password' => 'abc']);

        $this->postJson('/api/v1/login', [
            'email' => $user->email,
            'password' => 'abc',
            'device_id' => 'pixel-9',
        ])->assertOk()->assertJsonStructure(['access_token']);
    }

    private function signIn(string $email, string $password = 'wrong-password', string $ip = '10.0.0.1'): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => $ip])->postJson('/api/v1/login', [
            'email' => $email,
            'password' => $password,
            'device_id' => 'pixel-9',
        ]);
    }

    public function test_limits_sign_in_attempts_for_each_email_and_ip_address(): void
    {
        User::factory()->create(['email' => 'ana@example.com']);
        User::factory()->create(['email' => 'beto@example.com']);

        for ($i = 0; $i < AppServiceProvider::LOGIN_ATTEMPTS_PER_MINUTE; $i++) {
            $this->signIn('ana@example.com')->assertUnauthorized();
        }

        // Then even the right password waits, however the email is capitalized.
        $this->signIn(' ANA@example.com', 'password')
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertExactJson([
                'success' => false,
                'message' => 'Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo.',
            ]);

        // Other emails from that address, and that email from other addresses, are not held back.
        $this->signIn('beto@example.com', 'password')->assertOk();
        $this->signIn('ana@example.com', 'password', '10.0.0.2')->assertOk();

        // And it comes back after a minute.
        $this->travel(61)->seconds();

        $this->signIn('ana@example.com', 'password')->assertOk();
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
