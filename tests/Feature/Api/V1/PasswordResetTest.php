<?php

namespace Tests\Feature\Api\V1;

use App\Models\User;
use App\Notifications\ResetPassword;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Support\Facades\Exceptions;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

class PasswordResetTest extends TestCase
{
    use RefreshDatabase;

    private const SENT = [
        'success' => true,
        'message' => 'Si hay una cuenta con ese correo, le enviamos un enlace para cambiar la contraseña.',
    ];

    private const INVALID_LINK = [
        'success' => false,
        'message' => 'El enlace para cambiar la contraseña no es válido o ya venció. Pide uno nuevo.',
    ];

    private function askForLink(mixed $email, string $ip = '10.0.0.1'): TestResponse
    {
        return $this->withServerVariables(['REMOTE_ADDR' => $ip])
            ->postJson('/api/v1/password/forgot', ['email' => $email]);
    }

    private function resetPassword(array $overrides = []): TestResponse
    {
        return $this->postJson('/api/v1/password/reset', array_merge([
            'email' => 'ana@example.com',
            'token' => 'not-a-real-token',
            'password' => 'new-password',
            'c_password' => 'new-password',
        ], $overrides));
    }

    private function ana(): User
    {
        return User::factory()->create(['name' => 'Ana Lima', 'email' => 'ana@example.com']);
    }

    // Asking for the link

    public function test_emails_a_link_to_the_account(): void
    {
        Notification::fake();
        $ana = $this->ana();

        $this->askForLink('ana@example.com')->assertOk()->assertExactJson(self::SENT);

        Notification::assertSentTo(
            $ana,
            ResetPassword::class,
            fn (ResetPassword $email) => Password::tokenExists($ana, $email->token)
        );
        Notification::assertCount(1);
    }

    public function test_answers_the_same_when_the_email_has_no_account(): void
    {
        Notification::fake();

        $this->askForLink('nadie@example.com')->assertOk()->assertExactJson(self::SENT);

        Notification::assertNothingSent();
        $this->assertDatabaseCount('password_resets', 0);
    }

    public function test_the_email_may_be_typed_with_different_capitals(): void
    {
        Notification::fake();
        $ana = User::factory()->create(['email' => 'Ana@Example.com']);

        $this->askForLink('aNA@example.COM')->assertOk();

        Notification::assertSentTo($ana, ResetPassword::class);
    }

    /**
     * @return array<string, array{0: mixed}>
     */
    public static function invalidEmails(): array
    {
        return [
            'missing' => [null],
            'not an email' => ['ana'],
            'not text' => [['ana@example.com']],
        ];
    }

    #[DataProvider('invalidEmails')]
    public function test_asking_for_a_link_validates_the_email(mixed $email): void
    {
        $this->askForLink($email)->assertStatus(400)->assertJsonValidationErrors('email', 'error');
    }

    public function test_answers_the_same_when_the_email_cannot_be_sent_and_reports_why(): void
    {
        Exceptions::fake();
        $this->ana();
        Notification::shouldReceive('send')->andThrow(new RuntimeException('Mail server down'));

        $this->askForLink('ana@example.com')->assertOk()->assertExactJson(self::SENT);

        Exceptions::assertReported(fn (RuntimeException $e) => $e->getMessage() === 'Mail server down');
    }

    public function test_sends_one_link_a_minute_and_only_the_last_one_works(): void
    {
        Notification::fake();
        $ana = $this->ana();

        $this->askForLink('ana@example.com')->assertOk();
        $this->askForLink('ana@example.com')->assertOk()->assertExactJson(self::SENT);
        Notification::assertSentToTimes($ana, ResetPassword::class, 1);

        $this->travel(61)->seconds();
        $this->askForLink('ana@example.com')->assertOk();
        Notification::assertSentToTimes($ana, ResetPassword::class, 2);

        [$first, $last] = Notification::sent($ana, ResetPassword::class)->pluck('token')->all();
        $this->resetPassword(['token' => $first])->assertStatus(400)->assertExactJson(self::INVALID_LINK);
        $this->resetPassword(['token' => $last])->assertOk();
    }

    public function test_limits_links_for_each_email_from_anywhere(): void
    {
        Notification::fake();

        // Whether or not it has an account, so the limit doesn't tell either.
        for ($i = 1; $i <= AppServiceProvider::PASSWORD_LINKS_PER_EMAIL_PER_HOUR; $i++) {
            $this->askForLink('ana@example.com', "10.0.0.{$i}")->assertOk();
        }

        $this->askForLink('ANA@example.com', '10.0.1.1')
            ->assertTooManyRequests()
            ->assertHeader('Retry-After')
            ->assertExactJson([
                'success' => false,
                'message' => 'Pediste demasiados enlaces. Espera un rato e inténtalo de nuevo.',
            ]);
        $this->askForLink('beto@example.com', '10.0.1.1')->assertOk();

        $this->travel(61)->minutes();
        $this->askForLink('ana@example.com', '10.0.1.1')->assertOk();
    }

    public function test_limits_links_for_each_ip_address(): void
    {
        Notification::fake();

        for ($i = 1; $i <= AppServiceProvider::PASSWORD_LINKS_PER_MINUTE; $i++) {
            $this->askForLink("persona{$i}@example.com")->assertOk();
        }

        $this->askForLink('otra@example.com')->assertTooManyRequests();
        $this->askForLink('otra@example.com', '10.0.0.2')->assertOk();
    }

    // The email

    private function emailFor(User $user, string $token = 'abc123'): MailMessage
    {
        return (new ResetPassword($token))->toMail($user);
    }

    public function test_the_link_opens_the_web_app_with_the_token_after_the_hash(): void
    {
        config(['app.url' => 'https://montana.example/']);
        $user = User::factory()->create(['email' => 'ana+liga@example.com']);

        $this->assertSame(
            'https://montana.example/app/password/reset#token=abc123&email=ana%2Bliga%40example.com',
            $this->emailFor($user)->actionUrl
        );
    }

    public function test_the_link_never_follows_the_host_of_the_request(): void
    {
        Notification::fake();
        config(['app.url' => 'https://montana.example']);
        $ana = $this->ana();

        $this->postJson('http://evil.example/api/v1/password/forgot', ['email' => 'ana@example.com'])->assertOk();

        Notification::assertSentTo($ana, ResetPassword::class, function (ResetPassword $email) use ($ana) {
            $html = (string) $email->toMail($ana)->render();

            return str_contains($html, 'https://montana.example/app/password/reset')
                && ! str_contains($html, 'evil.example');
        });
    }

    public function test_the_email_is_in_spanish_and_never_shows_the_accounts_name(): void
    {
        $email = $this->emailFor($this->ana());
        $html = (string) $email->render();

        $this->assertSame('Cambia tu contraseña de Montana', $email->subject);

        foreach ([
            'Recibimos una solicitud para cambiar la contraseña de tu cuenta.',
            'Cambiar contraseña',
            'El enlace funciona una sola vez y vence en 60 minutos.',
            'Si no fuiste tú, ignora este correo',
            'no funciona, copia este enlace',
            'Todos los derechos reservados.',
        ] as $text) {
            $this->assertStringContainsString($text, $html);
        }

        // Whoever signed up with this email chose the name, not its owner.
        $this->assertStringNotContainsString('Ana Lima', $html);
        $this->assertStringNotContainsString('having trouble', $html);
    }

    // Choosing the new password

    public function test_sets_the_new_password_and_signs_in_with_it(): void
    {
        $token = Password::createToken($this->ana());

        $this->resetPassword(['token' => $token])->assertOk()->assertExactJson([
            'success' => true,
            'message' => 'Contraseña actualizada correctamente. Inicia sesión con la nueva.',
        ]);

        $credentials = ['email' => 'ana@example.com', 'device_id' => 'pixel-9'];
        $this->postJson('/api/v1/login', [...$credentials, 'password' => 'password'])->assertUnauthorized();
        $this->postJson('/api/v1/login', [...$credentials, 'password' => 'new-password'])->assertOk();
    }

    public function test_ends_every_session_of_that_account_only(): void
    {
        $ana = $this->ana();
        $ana->createToken('pixel-9');
        $session = $ana->createToken('iphone-15')->plainTextToken;
        $beto = User::factory()->create();
        $beto->createToken('pixel-9');

        $this->resetPassword(['token' => Password::createToken($ana)])->assertOk();

        $this->assertSame(0, $ana->tokens()->count());
        $this->assertSame(1, $beto->tokens()->count());
        $this->withToken($session)->getJson('/api/v1/user')->assertUnauthorized();
    }

    public function test_a_link_works_once(): void
    {
        $ana = $this->ana();
        $token = Password::createToken($ana);

        $this->resetPassword(['token' => $token])->assertOk();
        $this->resetPassword(['token' => $token, 'password' => 'another-one', 'c_password' => 'another-one'])
            ->assertStatus(400)
            ->assertExactJson(self::INVALID_LINK);

        $this->assertTrue(Hash::check('new-password', $ana->refresh()->password));
    }

    public function test_a_link_stops_working_after_an_hour(): void
    {
        $ana = $this->ana();
        $token = Password::createToken($ana);

        $this->travel(61)->minutes();

        $this->resetPassword(['token' => $token])->assertStatus(400)->assertExactJson(self::INVALID_LINK);
        $this->assertTrue(Hash::check('password', $ana->refresh()->password));
    }

    public function test_a_link_only_works_for_its_own_account(): void
    {
        $this->ana();
        $beto = User::factory()->create(['email' => 'beto@example.com']);

        $this->resetPassword(['token' => Password::createToken($beto)])
            ->assertStatus(400)
            ->assertExactJson(self::INVALID_LINK);
    }

    public function test_an_unknown_email_gets_the_same_answer_as_a_wrong_token(): void
    {
        $this->resetPassword()->assertStatus(400)->assertExactJson(self::INVALID_LINK);

        Password::createToken($this->ana());
        $this->resetPassword()->assertStatus(400)->assertExactJson(self::INVALID_LINK);
    }

    /**
     * @return array<string, array{0: array<string, mixed>, 1: string}>
     */
    public static function invalidResets(): array
    {
        return [
            'missing email' => [['email' => null], 'email'],
            'email not text' => [['email' => ['ana@example.com']], 'email'],
            'missing token' => [['token' => null], 'token'],
            'token not text' => [['token' => ['abc']], 'token'],
            'missing password' => [['password' => null], 'password'],
            'password of 7 characters' => [['password' => 'seven77', 'c_password' => 'seven77'], 'password'],
            'password mismatch' => [['c_password' => 'something-else'], 'c_password'],
        ];
    }

    #[DataProvider('invalidResets')]
    public function test_resetting_validates_input_and_keeps_the_link_working(array $overrides, string $field): void
    {
        $token = Password::createToken($this->ana());

        $this->resetPassword(['token' => $token, ...$overrides])
            ->assertStatus(400)
            ->assertJsonValidationErrors($field, 'error');

        $this->resetPassword(['token' => $token])->assertOk();
    }
}
