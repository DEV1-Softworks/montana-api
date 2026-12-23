<?php

namespace Tests\Feature\Api\V1;

use App\Models\Profile;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * A signed-in user changing the name or the email of their own account.
 */
class AccountDetailsTest extends TestCase
{
    use RefreshDatabase;

    private const URL = '/api/v1/user';

    private const PASSWORD = 'secreto-de-ana';

    private const NEW_EMAIL = 'ana.lopez@example.com';

    private User $ana;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ana = User::factory()->create(['name' => 'Ana', 'email' => 'ana@example.com', 'password' => self::PASSWORD]);
    }

    /**
     * What the account has, with whatever the test changes of it.
     *
     * @param  array<string, mixed>  $changes
     * @param  array<string, string>  $headers
     */
    private function update(array $changes = [], array $headers = []): TestResponse
    {
        return $this->putJson(self::URL, array_merge(['name' => 'Ana', 'email' => 'ana@example.com'], $changes), $headers);
    }

    /**
     * @param  array<string, mixed>  $changes
     */
    private function changeEmail(string $email = self::NEW_EMAIL, array $changes = []): TestResponse
    {
        return $this->update(array_merge(['email' => $email, 'current_password' => self::PASSWORD], $changes));
    }

    private function signIn(string $email): TestResponse
    {
        return $this->postJson('/api/v1/login', ['email' => $email, 'password' => self::PASSWORD, 'device_id' => 'otro']);
    }

    /** Each request is by whoever its token says, not by the one before. */
    private function as(?string $token): static
    {
        $this->app['auth']->forgetGuards();

        return null === $token ? $this->withoutToken() : $this->withToken($token);
    }

    private function assertNothingChanged(): void
    {
        $this->ana->refresh();

        $this->assertSame('Ana', $this->ana->name);
        $this->assertSame('ana@example.com', $this->ana->email);
    }

    // The name

    public function test_the_user_changes_their_name_without_their_password(): void
    {
        Sanctum::actingAs($this->ana);

        $this->update(['name' => 'Ana López'])
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'message' => 'Datos actualizados correctamente.',
                'data' => $this->getJson(self::URL)->json('data'),
            ])
            ->assertJsonPath('data.name', 'Ana López')
            ->assertJsonPath('data.email', 'ana@example.com')
            ->assertJsonPath('data.profile', null)
            ->assertJsonMissingPath('data.password');

        $this->ana->refresh();
        $this->assertSame('Ana López', $this->ana->name);
        $this->assertSame('ana@example.com', $this->ana->email);
        $this->assertTrue(Hash::check(self::PASSWORD, $this->ana->password));
    }

    public function test_the_answer_carries_the_profile_as_the_current_user_does(): void
    {
        Profile::factory()->create(['user_id' => $this->ana->id, 'first_name' => 'Ana', 'last_name' => 'López']);
        Sanctum::actingAs($this->ana);

        $this->update(['name' => 'anita'])
            ->assertOk()
            ->assertJsonPath('data.name', 'anita')
            ->assertJsonPath('data.profile.last_name', 'López');
    }

    public function test_teammates_see_the_new_name(): void
    {
        $beto = User::factory()->create();
        $team = Team::factory()->create(['captain_user_id' => $beto->id]);
        TeamMember::create(['team_id' => $team->id, 'user_id' => $this->ana->id]);

        Sanctum::actingAs($this->ana);
        $this->update(['name' => 'Ana López'])->assertOk();

        Sanctum::actingAs($beto);
        $this->getJson("/api/v1/teams/{$team->id}/members")
            ->assertOk()
            ->assertJsonPath('members.0.user.name', 'Ana López');
    }

    public function test_a_new_name_leaves_the_sessions_and_an_emailed_link_alone(): void
    {
        $here = $this->ana->createToken('aqui')->plainTextToken;
        $there = $this->ana->createToken('alla')->plainTextToken;
        Password::createToken($this->ana);

        $this->as($here)->update(['name' => 'Ana López'])->assertOk();

        $this->as($there)->getJson(self::URL)->assertOk()->assertJsonPath('data.name', 'Ana López');
        $this->assertDatabaseHas('password_resets', ['email' => 'ana@example.com']);
    }

    public function test_sending_what_the_account_has_changes_nothing(): void
    {
        Sanctum::actingAs($this->ana);
        $before = $this->ana->updated_at;

        $this->update()->assertOk()->assertJsonPath('data.name', 'Ana');
        // Nor is a password looked at when the email stays.
        $this->update(['current_password' => 'no-es-esta'])->assertOk();

        $this->assertNothingChanged();
        $this->assertEquals($before, $this->ana->updated_at);
    }

    // The email

    public function test_the_user_changes_their_email_with_their_password(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changeEmail()
            ->assertOk()
            ->assertJsonPath('message', 'Datos actualizados correctamente.')
            ->assertJsonPath('data.email', self::NEW_EMAIL)
            ->assertJsonPath('data.name', 'Ana');

        $this->assertSame(self::NEW_EMAIL, $this->ana->refresh()->email);

        // From now on it is the one they sign in with.
        $this->as(null)->signIn(self::NEW_EMAIL)->assertOk()->assertJsonStructure(['access_token']);
        $this->as(null)->signIn('ana@example.com')->assertStatus(401);
    }

    public function test_the_name_and_the_email_change_together(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changeEmail(self::NEW_EMAIL, ['name' => 'Ana López'])
            ->assertOk()
            ->assertJsonPath('data.name', 'Ana López')
            ->assertJsonPath('data.email', self::NEW_EMAIL);
    }

    public function test_a_new_email_needs_the_password(): void
    {
        Sanctum::actingAs($this->ana);

        $this->update(['email' => self::NEW_EMAIL, 'name' => 'Ana López'])
            ->assertStatus(400)
            ->assertExactJson([
                'success' => false,
                'error' => ['current_password' => ['Escribe tu contraseña actual para cambiar tu correo electrónico.']],
            ]);
        $this->changeEmail(self::NEW_EMAIL, ['current_password' => ['x']])
            ->assertStatus(400)
            ->assertJsonStructure(['error' => ['current_password']]);

        // Not even the name changes when the request is turned down.
        $this->assertNothingChanged();
    }

    public function test_the_password_must_be_right(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changeEmail(self::NEW_EMAIL, ['current_password' => 'no-es-esta', 'name' => 'Ana López'])
            ->assertStatus(400)
            ->assertExactJson([
                'success' => false,
                'error' => ['current_password' => ['La contraseña actual no es correcta.']],
            ]);

        $this->assertNothingChanged();
    }

    public function test_a_new_email_keeps_the_sessions(): void
    {
        $here = $this->ana->createToken('aqui')->plainTextToken;
        $there = $this->ana->createToken('alla')->plainTextToken;

        $this->as($here)->changeEmail()->assertOk();

        $this->as($here)->getJson(self::URL)->assertOk()->assertJsonPath('data.email', self::NEW_EMAIL);
        $this->as($there)->getJson(self::URL)->assertOk()->assertJsonPath('data.email', self::NEW_EMAIL);
    }

    public function test_a_new_email_cancels_a_link_sent_to_the_old_one(): void
    {
        $token = Password::createToken($this->ana);
        Sanctum::actingAs($this->ana);

        $this->changeEmail()->assertOk();

        $this->assertDatabaseCount('password_resets', 0);
        // Whoever reads the old mailbox can't choose the password with it.
        foreach (['ana@example.com', self::NEW_EMAIL] as $email) {
            $this->postJson('/api/v1/password/reset', [
                'email' => $email, 'token' => $token, 'password' => 'otra-clave-123', 'c_password' => 'otra-clave-123',
            ])->assertStatus(400);
        }
        $this->assertTrue(Hash::check(self::PASSWORD, $this->ana->refresh()->password));
    }

    public function test_a_new_email_is_no_longer_a_verified_one(): void
    {
        $this->ana->forceFill(['email_verified_at' => now()])->save();
        Sanctum::actingAs($this->ana);

        $this->update(['name' => 'Ana López'])->assertOk();
        $this->assertNotNull($this->ana->refresh()->email_verified_at);

        $this->changeEmail(self::NEW_EMAIL, ['name' => 'Ana López'])->assertOk();
        $this->assertNull($this->ana->refresh()->email_verified_at);
    }

    public function test_the_email_of_another_account_is_taken(): void
    {
        User::factory()->create(['email' => 'Beto@Example.com']);
        Sanctum::actingAs($this->ana);

        foreach (['Beto@Example.com', 'beto@example.com', 'BETO@EXAMPLE.COM'] as $email) {
            $this->changeEmail($email, ['name' => 'Ana López'])
                ->assertStatus(400)
                ->assertExactJson([
                    'success' => false,
                    'error' => ['email' => ['Ya hay una cuenta con este correo electrónico.']],
                ]);
        }

        $this->assertNothingChanged();
    }

    public function test_whether_an_email_is_taken_is_told_only_with_the_password(): void
    {
        User::factory()->create(['email' => 'beto@example.com']);
        Sanctum::actingAs($this->ana);

        $this->changeEmail('beto@example.com', ['current_password' => 'no-es-esta'])
            ->assertStatus(400)
            ->assertExactJson([
                'success' => false,
                'error' => ['current_password' => ['La contraseña actual no es correcta.']],
            ]);
    }

    public function test_the_user_can_change_how_their_own_email_is_written(): void
    {
        Sanctum::actingAs($this->ana);

        // It is still another email to sign in with, so it asks the same.
        $this->update(['email' => 'Ana@Example.com'])->assertStatus(400)->assertJsonStructure(['error' => ['current_password']]);
        $this->changeEmail('Ana@Example.com')->assertOk()->assertJsonPath('data.email', 'Ana@Example.com');

        $this->assertSame('Ana@Example.com', $this->ana->refresh()->email);
    }

    public function test_the_email_left_behind_is_free_for_a_new_account(): void
    {
        Sanctum::actingAs($this->ana);
        $this->changeEmail()->assertOk();

        $this->as(null)->postJson('/api/v1/register', [
            'name' => 'Otra Ana', 'email' => 'ana@example.com', 'password' => 'clave-de-otra', 'c_password' => 'clave-de-otra', 'device_id' => 'x',
        ])->assertOk();

        $this->assertSame(2, User::count());
    }

    // What is checked of both

    public function test_the_name_and_the_email_are_checked(): void
    {
        Sanctum::actingAs($this->ana);

        $this->putJson(self::URL, [])
            ->assertStatus(400)
            ->assertExactJson([
                'success' => false,
                'error' => [
                    'name' => ['El campo nombre es obligatorio.'],
                    'email' => ['El campo correo electrónico es obligatorio.'],
                ],
            ]);
        $this->update(['name' => str_repeat('a', 256)])->assertStatus(400)->assertJsonStructure(['error' => ['name']]);
        $this->update(['name' => ['Ana']])->assertStatus(400)->assertJsonStructure(['error' => ['name']]);
        $this->update(['name' => '   '])->assertStatus(400)->assertJsonStructure(['error' => ['name']]);

        $this->assertNothingChanged();
    }

    public function test_the_new_email_must_be_one(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changeEmail('no-es-un-correo')
            ->assertStatus(400)
            ->assertJsonPath('error.email.0', 'Escribe un correo electrónico válido.');
        $this->changeEmail(str_repeat('a', 250).'@example.com')->assertStatus(400)->assertJsonStructure(['error' => ['email']]);
        $this->update(['email' => ['ana@example.com']])->assertStatus(400)->assertJsonStructure(['error' => ['email']]);

        $this->assertNothingChanged();
    }

    public function test_a_name_of_255_characters_fits(): void
    {
        Sanctum::actingAs($this->ana);

        $this->update(['name' => str_repeat('a', 255)])->assertOk();
    }

    public function test_a_disposable_email_is_not_taken_as_the_new_one(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changeEmail('ana@mailinator.com')
            ->assertStatus(400)
            ->assertJsonPath('error.email.0', 'No se permiten correos electrónicos temporales o desechables.');

        $this->assertNothingChanged();
    }

    public function test_an_account_with_a_disposable_email_still_changes_its_name(): void
    {
        $old = User::factory()->create(['name' => 'Dana', 'email' => 'dana@mailinator.com']);
        Sanctum::actingAs($old);

        $this->update(['name' => 'Dana Ruiz', 'email' => 'dana@mailinator.com'])->assertOk();

        $this->assertSame('Dana Ruiz', $old->refresh()->name);
    }

    public function test_a_name_is_kept_as_written_but_for_the_spaces_around_it(): void
    {
        Sanctum::actingAs($this->ana);

        $this->update(['name' => '  Ana  María <b>Ñ</b>  '])->assertOk()->assertJsonPath('data.name', 'Ana  María <b>Ñ</b>');
    }

    // Who, and how often

    public function test_changing_the_details_requires_authentication(): void
    {
        $this->update(['name' => 'Otra'])->assertStatus(401);

        $this->assertNothingChanged();
    }

    public function test_it_only_ever_changes_the_account_that_asks(): void
    {
        $beto = User::factory()->create(['name' => 'Beto', 'email' => 'beto@example.com']);
        Sanctum::actingAs($this->ana);

        $this->update(['name' => 'Ana López', 'id' => $beto->id, 'user_id' => $beto->id, 'password' => 'otra-clave-123'])->assertOk();

        $beto->refresh();
        $this->assertSame('Beto', $beto->name);
        $this->assertSame('beto@example.com', $beto->email);
        // And nothing but the name and the email.
        $this->assertTrue(Hash::check(self::PASSWORD, $this->ana->refresh()->password));
    }

    public function test_a_retried_change_answers_as_the_first_did(): void
    {
        $here = $this->ana->createToken('aqui')->plainTextToken;
        $headers = ['Idempotency-Key' => 'details-1'];

        $change = ['name' => 'Ana López', 'email' => self::NEW_EMAIL, 'current_password' => self::PASSWORD];

        $first = $this->as($here)->putJson(self::URL, $change, $headers)->assertOk()->json();

        $this->as($here)->putJson(self::URL, $change, $headers)
            ->assertOk()
            ->assertHeader('Idempotent-Replayed', 'true')
            ->assertExactJson($first);
    }

    public function test_guessing_the_password_with_it_is_limited(): void
    {
        Sanctum::actingAs($this->ana);

        for ($i = 0; $i < AppServiceProvider::PASSWORD_CHECKS_PER_MINUTE; $i++) {
            $this->changeEmail(self::NEW_EMAIL, ['current_password' => "intento-{$i}"])->assertStatus(400);
        }

        // Right or wrong by now: every try counts.
        $this->changeEmail()
            ->assertStatus(429)
            ->assertExactJson(['success' => false, 'message' => 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.']);
        // The other two that ask for it share the count.
        $this->putJson('/api/v1/user/password', [
            'current_password' => self::PASSWORD, 'password' => 'otra-clave-123', 'c_password' => 'otra-clave-123',
        ])->assertStatus(429);
        $this->deleteJson(self::URL, ['password' => self::PASSWORD])->assertStatus(429);

        $this->assertNothingChanged();
        // The rest of the API goes on.
        $this->getJson(self::URL)->assertOk();
    }
}
