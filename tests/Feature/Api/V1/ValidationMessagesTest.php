<?php

namespace Tests\Feature\Api\V1;

use App\Models\League;
use App\Models\Team;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * The app shows the API's validation messages to people as they are, so
 * they must be in Spanish and name each field in Spanish too.
 */
class ValidationMessagesTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_api_speaks_spanish(): void
    {
        $this->assertSame('es', app()->getLocale());
    }

    /**
     * Every endpoint that validates its input, with the message each
     * missing field gets.
     *
     * @return array<string, array{0: string, 1: string, 2: array<string, string>}>
     */
    public static function endpoints(): array
    {
        return [
            'register' => ['POST', '/api/v1/register', [
                'name' => 'El campo nombre es obligatorio.',
                'email' => 'El campo correo electrónico es obligatorio.',
                'password' => 'El campo contraseña es obligatorio.',
                'c_password' => 'El campo confirmación de contraseña es obligatorio.',
                'device_id' => 'El campo dispositivo es obligatorio.',
            ]],
            'login' => ['POST', '/api/v1/login', [
                'email' => 'El campo correo electrónico es obligatorio.',
                'password' => 'El campo contraseña es obligatorio.',
                'device_id' => 'El campo dispositivo es obligatorio.',
            ]],
            'change password' => ['PUT', '/api/v1/user/password', [
                'current_password' => 'El campo contraseña actual es obligatorio.',
                'password' => 'El campo contraseña es obligatorio.',
                'c_password' => 'El campo confirmación de contraseña es obligatorio.',
            ]],
            'delete account' => ['DELETE', '/api/v1/user', [
                'password' => 'El campo contraseña es obligatorio.',
            ]],
            'user lookup' => ['POST', '/api/v1/users/lookup', [
                'email' => 'El campo correo electrónico es obligatorio.',
            ]],
            'profile' => ['POST', '/api/v1/user/profile', [
                'first_name' => 'El campo nombre es obligatorio.',
                'last_name' => 'El campo apellidos es obligatorio.',
                'birth_date' => 'El campo fecha de nacimiento es obligatorio.',
                'bloodtype' => 'El campo tipo de sangre es obligatorio.',
                'phone' => 'El campo teléfono es obligatorio.',
                'gender' => 'El campo género es obligatorio.',
                'country' => 'El campo país es obligatorio.',
                'state' => 'El campo estado es obligatorio.',
            ]],
            'create team' => ['POST', '/api/v1/teams', [
                'team_name' => 'El campo nombre del equipo es obligatorio.',
                'foundation_date' => 'El campo fecha de fundación es obligatorio.',
                'sport' => 'El campo deporte es obligatorio.',
            ]],
            'drop player' => ['POST', '/api/v1/teams/members/drop', [
                'team_id' => 'El campo equipo es obligatorio.',
                'user_id' => 'El campo usuario es obligatorio.',
            ]],
            'create league' => ['POST', '/api/v1/leagues', [
                'league_name' => 'El campo nombre de la liga es obligatorio.',
                'address' => 'El campo dirección es obligatorio.',
                'latitude' => 'El campo latitud es obligatorio.',
                'longitude' => 'El campo longitud es obligatorio.',
            ]],
        ];
    }

    /**
     * @param  array<string, string>  $expected
     */
    #[DataProvider('endpoints')]
    public function test_missing_fields_are_named_in_spanish(string $method, string $uri, array $expected): void
    {
        Sanctum::actingAs(User::factory()->create());

        $errors = $this->json($method, $uri, [])->assertStatus(400)->json('error');

        $this->assertSame($expected, array_map(fn (array $messages) => $messages[0], $errors));
    }

    public function test_updating_a_team_names_its_fields_in_spanish(): void
    {
        $captain = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['captain_user_id' => $captain->id]);

        $this->putJson("/api/v1/teams/{$team->id}", ['foundation_date' => 'ayer'])
            ->assertStatus(400)
            ->assertJsonPath('error.team_name.0', 'El campo nombre del equipo es obligatorio.')
            ->assertJsonPath('error.foundation_date.0', 'El campo fecha de fundación debe ser una fecha válida.');
    }

    public function test_inviting_a_player_names_its_field_in_spanish(): void
    {
        $captain = Sanctum::actingAs(User::factory()->create());
        $team = Team::factory()->create(['captain_user_id' => $captain->id]);

        $this->postJson("/api/v1/teams/{$team->id}/invitations", [])
            ->assertStatus(400)
            ->assertJsonPath('error.user_id.0', 'El campo usuario es obligatorio.');
        $this->postJson("/api/v1/teams/{$team->id}/invitations", ['user_id' => 999])
            ->assertStatus(400)
            ->assertJsonPath('error.user_id.0', 'No se encontró el valor del campo usuario.');
    }

    public function test_creating_a_tournament_names_its_fields_in_spanish(): void
    {
        $responsible = Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->for($responsible, 'responsible')->create();

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", ['description' => str_repeat('a', 256)])
            ->assertStatus(400)
            ->assertJsonPath('error.tournament_name.0', 'El campo nombre del torneo es obligatorio.')
            ->assertJsonPath('error.description.0', 'El campo descripción no debe tener más de 255 caracteres.')
            ->assertJsonPath('error.rules_url.0', 'El campo enlace del reglamento es obligatorio.');
    }

    public function test_tournament_rules_over_http_are_explained_in_spanish(): void
    {
        $responsible = Sanctum::actingAs(User::factory()->create());
        $league = League::factory()->for($responsible, 'responsible')->create();

        $this->postJson("/api/v1/leagues/{$league->id}/tournaments", ['rules_url' => 'http://example.com/reglamento.pdf'])
            ->assertStatus(400)
            ->assertJsonPath('error.rules_url.0', 'El reglamento debe ser un enlace que empiece con https://.');
    }

    /**
     * @return array<string, array{0: string, 1: array<string, mixed>, 2: string, 3: string}>
     */
    public static function invalidValues(): array
    {
        return [
            'email that is not one' => ['/api/v1/register', ['email' => 'ana@'], 'email', 'Escribe un correo electrónico válido.'],
            'password too short' => ['/api/v1/register', ['password' => 'corta', 'c_password' => 'corta'], 'password', 'La contraseña debe tener al menos 8 caracteres.'],
            'passwords that differ' => ['/api/v1/register', ['password' => 'uno', 'c_password' => 'dos'], 'c_password', 'Las contraseñas no coinciden.'],
            'name too long' => ['/api/v1/register', ['name' => str_repeat('a', 256)], 'name', 'El campo nombre no debe tener más de 255 caracteres.'],
            'born in the future' => ['/api/v1/user/profile', ['birth_date' => '2999-01-01'], 'birth_date', 'La fecha de nacimiento no puede ser futura.'],
            'unknown blood type' => ['/api/v1/user/profile', ['bloodtype' => 9], 'bloodtype', 'El valor del campo tipo de sangre no es válido.'],
            'state as text' => ['/api/v1/user/profile', ['state' => 'Jalisco'], 'state', 'El campo estado debe ser un número entero.'],
            'phone as a number' => ['/api/v1/user/profile', ['phone' => 5512345678], 'phone', 'El campo teléfono debe ser texto.'],
            'about me too long' => ['/api/v1/user/profile', ['about_me' => str_repeat('a', 256)], 'about_me', 'El campo acerca de mí no debe tener más de 255 caracteres.'],
            'picture over http' => ['/api/v1/user/profile', ['url_profile_picture' => 'http://example.com/ana.jpg'], 'url_profile_picture', 'La foto de perfil debe ser un enlace que empiece con https://.'],
            'WhatsApp too short' => ['/api/v1/user/profile', ['whatsapp_number' => '55123'], 'whatsapp_number', 'Escribe el número de WhatsApp a 10 dígitos.'],
            'WhatsApp as a number' => ['/api/v1/user/profile', ['whatsapp_number' => 5512345678], 'whatsapp_number', 'El campo número de WhatsApp debe ser texto.'],
            'Instagram without https' => ['/api/v1/user/profile', ['instagram_url' => 'instagram.com/ana'], 'instagram_url', 'Escribe el enlace a tu perfil de Instagram, como https://www.instagram.com/tu_usuario.'],
            'Instagram on another site' => ['/api/v1/user/profile', ['instagram_url' => 'https://example.com/ana'], 'instagram_url', 'Escribe el enlace a tu perfil de Instagram, como https://www.instagram.com/tu_usuario.'],
            'TikTok on another site' => ['/api/v1/user/profile', ['tiktok_url' => 'https://example.com/@ana'], 'tiktok_url', 'Escribe el enlace a tu perfil de TikTok, como https://www.tiktok.com/@tu_usuario.'],
            'logo over http' => ['/api/v1/teams', ['team_logo' => 'http://example.com/logo.png'], 'team_logo', 'El logotipo del equipo debe ser un enlace que empiece con https://.'],
            'brochure too long' => ['/api/v1/teams', ['brochure' => str_repeat('a', 256)], 'brochure', 'El campo folleto no debe tener más de 255 caracteres.'],
            'latitude off the map' => ['/api/v1/leagues', ['latitude' => 100], 'latitude', 'El campo latitud debe estar entre -90 y 90.'],
        ];
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    #[DataProvider('invalidValues')]
    public function test_invalid_values_are_explained_in_spanish(string $uri, array $payload, string $field, string $message): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson($uri, $payload)
            ->assertStatus(400)
            ->assertJsonPath("error.{$field}.0", $message);
    }

    public function test_an_email_already_registered_is_explained_in_spanish(): void
    {
        User::factory()->create(['email' => 'ana@example.com']);

        $this->postJson('/api/v1/register', [
            'name' => 'Ana',
            'email' => 'ana@example.com',
            'password' => 'secret-password',
            'c_password' => 'secret-password',
            'device_id' => 'pixel-9',
        ])
            ->assertStatus(400)
            ->assertJsonPath('error.email.0', 'Ya hay una cuenta con este correo electrónico.');
    }
}
