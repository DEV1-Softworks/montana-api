<?php

namespace Tests\Feature\Api\V1;

use App\Models\Fixture;
use App\Models\League;
use App\Models\Profile;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use App\Providers\AppServiceProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * What a signed-in user does with their own account: choosing a new
 * password, and deleting it.
 */
class AccountTest extends TestCase
{
    use RefreshDatabase;

    private const PASSWORD_URL = '/api/v1/user/password';

    private const ACCOUNT_URL = '/api/v1/user';

    private const OLD = 'secreto-de-antes';

    private const NEW = 'secreto-nuevo';

    private User $ana;

    protected function setUp(): void
    {
        parent::setUp();

        $this->ana = User::factory()->create(['name' => 'Ana', 'email' => 'ana@example.com', 'password' => self::OLD]);
    }

    /** A session of Ana's as a device has it: a token of its own. */
    private function sessionOn(string $device): string
    {
        return $this->ana->createToken($device)->plainTextToken;
    }

    /** Each request is by whoever its token says, not by the one before. */
    private function as(?string $token): static
    {
        $this->app['auth']->forgetGuards();

        return null === $token ? $this->withoutToken() : $this->withToken($token);
    }

    /**
     * @param  array<string, mixed>  $overrides
     */
    private function changePassword(array $overrides = [], array $headers = []): TestResponse
    {
        return $this->putJson(self::PASSWORD_URL, array_merge([
            'current_password' => self::OLD,
            'password' => self::NEW,
            'c_password' => self::NEW,
        ], $overrides), $headers);
    }

    private function signsInWith(string $password): bool
    {
        return 200 === $this->postJson('/api/v1/login', ['email' => 'ana@example.com', 'password' => $password, 'device_id' => 'check'])->status();
    }

    // Changing the password

    public function test_the_user_changes_their_password(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changePassword()
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'message' => 'Contraseña actualizada correctamente. Cerramos tu sesión en tus otros dispositivos.',
            ]);

        $this->assertTrue(Hash::check(self::NEW, $this->ana->refresh()->password));
        $this->assertFalse($this->signsInWith(self::OLD));
        $this->assertTrue($this->signsInWith(self::NEW));
    }

    public function test_changing_it_keeps_this_session_and_ends_the_others(): void
    {
        $here = $this->sessionOn('phone');
        $there = $this->sessionOn('laptop');
        $someoneElse = User::factory()->create()->createToken('theirs')->plainTextToken;

        $this->as($here)->changePassword()->assertOk();

        $this->as($here)->getJson(self::ACCOUNT_URL)->assertOk()->assertJsonPath('data.email', 'ana@example.com');
        $this->as($there)->getJson(self::ACCOUNT_URL)->assertUnauthorized();
        $this->as($someoneElse)->getJson(self::ACCOUNT_URL)->assertOk();
    }

    public function test_changing_it_cancels_a_link_to_choose_one_emailed_before(): void
    {
        $link = Password::createToken($this->ana);
        Sanctum::actingAs($this->ana);

        $this->changePassword()->assertOk();

        $this->postJson('/api/v1/password/reset', [
            'email' => 'ana@example.com',
            'token' => $link,
            'password' => 'la-de-alguien-mas',
            'c_password' => 'la-de-alguien-mas',
        ])->assertStatus(400);
        $this->assertTrue(Hash::check(self::NEW, $this->ana->refresh()->password));
    }

    public function test_the_password_they_have_must_be_right(): void
    {
        $here = $this->sessionOn('phone');
        $there = $this->sessionOn('laptop');

        $this->as($here)->changePassword(['current_password' => 'no-es-esta'])
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => ['current_password' => ['La contraseña actual no es correcta.']]]);

        $this->assertTrue(Hash::check(self::OLD, $this->ana->refresh()->password));
        $this->as($there)->getJson(self::ACCOUNT_URL)->assertOk();
    }

    public function test_the_new_password_is_checked_before_the_one_they_have(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changePassword(['current_password' => 'no-es-esta', 'password' => 'corta', 'c_password' => 'otra'])
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => [
                'password' => ['La contraseña debe tener al menos 8 caracteres.'],
                'c_password' => ['Las contraseñas no coinciden.'],
            ]]);
    }

    public function test_the_new_password_must_be_another_one(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changePassword(['password' => self::OLD, 'c_password' => self::OLD])
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => ['password' => ['La contraseña nueva debe ser distinta de la actual.']]]);
    }

    public function test_the_fields_of_a_password_change_must_be_text(): void
    {
        Sanctum::actingAs($this->ana);

        $this->changePassword(['current_password' => [self::OLD], 'password' => [self::NEW], 'c_password' => [self::NEW]])
            ->assertStatus(400)
            ->assertJsonValidationErrors(['current_password', 'password'], 'error');

        $this->assertTrue(Hash::check(self::OLD, $this->ana->refresh()->password));
    }

    public function test_an_old_short_password_can_be_changed(): void
    {
        // From before there was a minimum: it still signs in, and still counts.
        $this->ana->forceFill(['password' => 'abc'])->save();
        Sanctum::actingAs($this->ana);

        $this->changePassword(['current_password' => 'abc'])->assertOk();
    }

    public function test_changing_the_password_requires_authentication(): void
    {
        $this->changePassword()->assertUnauthorized();

        $this->assertTrue(Hash::check(self::OLD, $this->ana->refresh()->password));
    }

    public function test_a_retried_change_answers_as_the_first_did(): void
    {
        $here = $this->sessionOn('phone');
        $headers = ['Idempotency-Key' => 'password-1'];

        $this->as($here)->changePassword([], $headers)->assertOk();

        // Run again it would be turned down: the password it gives as
        // theirs is the old one by now.
        $this->as($here)->changePassword([], $headers)
            ->assertOk()
            ->assertHeader('Idempotent-Replayed', 'true')
            ->assertJsonPath('success', true);
    }

    public function test_guessing_the_password_is_limited(): void
    {
        Sanctum::actingAs($this->ana);

        for ($i = 0; $i < AppServiceProvider::PASSWORD_CHECKS_PER_MINUTE; $i++) {
            $this->changePassword(['current_password' => "intento-{$i}"])->assertStatus(400);
        }

        // Right or wrong by now: every try counts.
        $this->changePassword()
            ->assertStatus(429)
            ->assertExactJson(['success' => false, 'message' => 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.']);
        // Deleting the account asks for it too, and shares the count.
        $this->deleteJson(self::ACCOUNT_URL, ['password' => self::OLD])->assertStatus(429);

        $this->assertTrue(Hash::check(self::OLD, $this->ana->refresh()->password));
        $this->assertNotNull(User::find($this->ana->id));

        // The rest of the API goes on, and so does everyone else.
        $this->getJson(self::ACCOUNT_URL)->assertOk();
        Sanctum::actingAs(User::factory()->create(['password' => self::OLD]));
        $this->changePassword()->assertOk();
    }

    // Deleting the account

    private function deleteAccount(mixed $password = self::OLD, array $headers = []): TestResponse
    {
        return $this->deleteJson(self::ACCOUNT_URL, ['password' => $password], $headers);
    }

    /** Team Rex, of another captain, with Ana and Beto playing on it. */
    private function rex(): Team
    {
        $rex = Team::factory()->create(['team_name' => 'Team Rex']);
        $beto = User::factory()->create(['name' => 'Beto']);
        $rex->members()->createMany([['user_id' => $this->ana->id], ['user_id' => $beto->id]]);

        return $rex;
    }

    /**
     * Team Rex 3–1 Halcones in a soccer tournament of somebody else's
     * league, with one more match for Team Rex to play.
     */
    private function playedMatch(Team $rex): Fixture
    {
        $tournament = Tournament::factory()->for(League::factory())->create();
        $halcones = Team::factory()->create(['team_name' => 'Halcones']);
        $tournament->fixtures()->create(['round' => 2, 'home_team_id' => $halcones->id, 'away_team_id' => $rex->id, 'match_date' => '2027-01-23']);

        return $tournament->fixtures()->create([
            'round' => 1,
            'home_team_id' => $rex->id,
            'away_team_id' => $halcones->id,
            'match_date' => '2027-01-16',
            'home_score' => 3,
            'away_score' => 1,
        ]);
    }

    public function test_the_user_deletes_their_account(): void
    {
        $here = $this->sessionOn('phone');
        $there = $this->sessionOn('laptop');

        $this->as($here)->deleteAccount()
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Tu cuenta fue eliminada.']);

        $this->assertNull(User::find($this->ana->id));
        $this->as($here)->getJson(self::ACCOUNT_URL)->assertUnauthorized();
        $this->as($there)->getJson(self::ACCOUNT_URL)->assertUnauthorized();
        $this->as(null);
        $this->assertFalse($this->signsInWith(self::OLD));
    }

    public function test_deleting_it_takes_everything_that_is_theirs_alone(): void
    {
        Profile::factory()->for($this->ana)->create(['phone' => '8112345678']);
        $rex = $this->rex();
        $left = Team::factory()->create();
        $left->members()->create(['user_id' => $this->ana->id])->delete();
        $match = $this->playedMatch($rex);
        $match->players()->create(['team_id' => $rex->id, 'user_id' => $this->ana->id, 'scores' => 2, 'yellow_cards' => 1]);
        Password::createToken($this->ana);
        Sanctum::actingAs($this->ana);
        $this->postJson('/api/v1/teams/members/drop', ['team_id' => $left->id, 'user_id' => $this->ana->id], ['Idempotency-Key' => 'k-1']);

        $this->deleteAccount()->assertOk();

        $id = $this->ana->id;
        $this->assertSame(0, DB::table('users')->where('id', $id)->count());
        $this->assertSame(0, DB::table('profile')->where('user_id', $id)->count());
        // The team they left long ago too.
        $this->assertSame(0, DB::table('team_members')->where('user_id', $id)->count());
        $this->assertSame(0, DB::table('fixture_players')->where('user_id', $id)->count());
        $this->assertSame(0, DB::table('personal_access_tokens')->where('tokenable_id', $id)->count());
        $this->assertSame(0, DB::table('idempotency_keys')->where('user_id', $id)->count());
        $this->assertSame(0, DB::table('password_resets')->where('email', 'ana@example.com')->count());
    }

    public function test_deleting_it_leaves_everyone_else_as_they_were(): void
    {
        $rex = $this->rex();
        $beto = User::where('name', 'Beto')->firstOrFail();
        Profile::factory()->for($beto)->create();
        $match = $this->playedMatch($rex);
        $match->players()->create(['team_id' => $rex->id, 'user_id' => $this->ana->id, 'scores' => 2]);
        $match->players()->create(['team_id' => $rex->id, 'user_id' => $beto->id, 'scores' => 1, 'red_card' => true]);
        $betoToken = $beto->createToken('phone')->plainTextToken;
        Sanctum::actingAs($this->ana);

        $this->deleteAccount()->assertOk();

        $this->as($betoToken)->getJson(self::ACCOUNT_URL)->assertOk()->assertJsonPath('data.profile.user_id', $beto->id);
        $this->getJson("/api/v1/teams/{$rex->id}/members")
            ->assertOk()
            ->assertJsonCount(1, 'members')
            ->assertJsonPath('members.0.user.name', 'Beto');
        // The match and its result stay, with what was noted of the others.
        $stats = $this->getJson("/api/v1/tournaments/{$match->tournament_id}/stats")->assertOk();
        $this->assertSame(['Beto'], array_column(array_column($stats->json('data.scorers'), 'player'), 'name'));
        $stats->assertJsonPath('data.suspended.0.player.name', 'Beto');
        $this->getJson("/api/v1/tournaments/{$match->tournament_id}/fixtures/{$match->id}/stats")->assertOk();
        $this->getJson("/api/v1/tournaments/{$match->tournament_id}/standings")
            ->assertOk()
            ->assertJsonPath('data.0.team.team_name', 'Team Rex')
            ->assertJsonPath('data.0.score_for', 3);
    }

    public function test_a_suspended_player_who_deletes_their_account_is_no_longer_listed(): void
    {
        $rex = $this->rex();
        $match = $this->playedMatch($rex);
        $match->players()->create(['team_id' => $rex->id, 'user_id' => $this->ana->id, 'red_card' => true]);
        $captain = User::findOrFail($rex->captain_user_id);
        Sanctum::actingAs($captain);
        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertJsonCount(1, 'data');

        Sanctum::actingAs($this->ana);
        $this->deleteAccount()->assertOk();

        Sanctum::actingAs($captain);
        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertJsonCount(0, 'data');
        $this->getJson("/api/v1/tournaments/{$match->tournament_id}/stats")->assertOk()->assertJsonPath('data.suspended', []);
        $this->getJson("/api/v1/teams/{$rex->id}/suspensions")->assertOk()->assertJsonPath('data', []);
    }

    public function test_the_password_must_be_right_to_delete_the_account(): void
    {
        Profile::factory()->for($this->ana)->create();
        $here = $this->sessionOn('phone');

        $this->as($here)->deleteAccount('no-es-esta')
            ->assertStatus(400)
            ->assertExactJson(['success' => false, 'error' => ['password' => ['La contraseña no es correcta.']]]);

        $this->assertNotNull(User::find($this->ana->id));
        $this->assertNotNull($this->ana->profile()->first());
        $this->as($here)->getJson(self::ACCOUNT_URL)->assertOk();
    }

    public function test_the_password_to_delete_the_account_must_be_text(): void
    {
        Sanctum::actingAs($this->ana);

        $this->deleteAccount([self::OLD])->assertStatus(400)->assertJsonValidationErrors(['password'], 'error');
        $this->deleteJson(self::ACCOUNT_URL)->assertStatus(400)->assertJsonValidationErrors(['password'], 'error');

        $this->assertNotNull(User::find($this->ana->id));
    }

    public function test_deleting_the_account_requires_authentication(): void
    {
        $this->deleteAccount()->assertUnauthorized();

        $this->assertNotNull(User::find($this->ana->id));
    }

    public function test_a_captain_deletes_their_teams_first(): void
    {
        $toros = Team::factory()->create(['team_name' => 'Toros', 'captain_user_id' => $this->ana->id]);
        $aguilas = Team::factory()->create(['team_name' => 'Águilas', 'captain_user_id' => $this->ana->id]);
        // One they deleted already doesn't hold them.
        Team::factory()->create(['captain_user_id' => $this->ana->id])->delete();
        Sanctum::actingAs($this->ana);

        $this->deleteAccount()
            ->assertConflict()
            ->assertExactJson([
                'success' => false,
                'message' => 'Antes de eliminar tu cuenta, cede o elimina los equipos que capitaneas.',
                'data' => [
                    'teams' => [
                        ['id' => $toros->id, 'team_name' => 'Toros'],
                        ['id' => $aguilas->id, 'team_name' => 'Águilas'],
                    ],
                    'leagues' => [],
                ],
            ]);

        $this->assertNotNull(User::find($this->ana->id));

        $this->deleteJson("/api/v1/teams/{$toros->id}")->assertOk();
        $this->deleteJson("/api/v1/teams/{$aguilas->id}")->assertOk();
        $this->deleteAccount()->assertOk();

        $this->assertNull(User::find($this->ana->id));
    }

    public function test_the_responsible_user_of_a_league_deletes_it_first(): void
    {
        $league = League::factory()->for($this->ana, 'responsible')->create(['league_name' => 'Liga Norte']);
        League::factory()->for($this->ana, 'responsible')->create()->delete();
        Sanctum::actingAs($this->ana);

        $this->deleteAccount()
            ->assertConflict()
            ->assertExactJson([
                'success' => false,
                'message' => 'Antes de eliminar tu cuenta, elimina las ligas de las que eres responsable.',
                'data' => ['teams' => [], 'leagues' => [['id' => $league->id, 'league_name' => 'Liga Norte']]],
            ]);

        $this->deleteJson("/api/v1/leagues/{$league->id}")->assertOk();
        $this->deleteAccount()->assertOk();
    }

    public function test_someone_with_teams_and_leagues_is_told_of_both(): void
    {
        Team::factory()->create(['captain_user_id' => $this->ana->id]);
        League::factory()->for($this->ana, 'responsible')->create();
        Profile::factory()->for($this->ana)->create();
        Sanctum::actingAs($this->ana);

        $this->deleteAccount()
            ->assertConflict()
            ->assertJsonPath('message', 'Antes de eliminar tu cuenta, cede o elimina los equipos que capitaneas y elimina las ligas de las que eres responsable.')
            ->assertJsonCount(1, 'data.teams')
            ->assertJsonCount(1, 'data.leagues');

        // Nothing went: not half an account.
        $this->assertNotNull($this->ana->profile()->first());
    }

    public function test_a_team_deleted_by_its_captain_keeps_its_matches_once_the_captain_is_gone(): void
    {
        $toros = Team::factory()->create(['team_name' => 'Toros', 'captain_user_id' => $this->ana->id]);
        $match = $this->playedMatch($toros);
        Sanctum::actingAs($this->ana);
        $this->deleteJson("/api/v1/teams/{$toros->id}")->assertOk();

        $this->deleteAccount()->assertOk();

        Sanctum::actingAs(User::factory()->create());
        $this->getJson("/api/v1/tournaments/{$match->tournament_id}/standings")
            ->assertOk()
            ->assertJsonPath('data.0.team.team_name', 'Toros');
        $this->getJson("/api/v1/tournaments/{$match->tournament_id}/fixtures")->assertOk()->assertJsonCount(2, 'data');
    }

    public function test_the_email_of_a_deleted_account_can_sign_up_again_from_scratch(): void
    {
        Profile::factory()->for($this->ana)->create();
        $rex = $this->rex();
        Sanctum::actingAs($this->ana);
        $this->deleteAccount()->assertOk();
        $this->as(null);

        $token = $this->postJson('/api/v1/register', [
            'name' => 'Ana otra vez',
            'email' => 'ana@example.com',
            'password' => self::NEW,
            'c_password' => self::NEW,
            'device_id' => 'phone',
        ])->assertOk()->json('access_token');

        $this->as($token)->getJson(self::ACCOUNT_URL)
            ->assertOk()
            ->assertJsonPath('data.name', 'Ana otra vez')
            ->assertJsonPath('data.profile', null);
        $this->assertNotSame($this->ana->id, User::where('email', 'ana@example.com')->value('id'));
        $this->getJson('/api/v1/user/teams')->assertOk()->assertJsonPath('data', []);
        $this->assertSame(1, $rex->members()->count());
    }

    public function test_a_retried_deletion_finds_the_session_gone(): void
    {
        $here = $this->sessionOn('phone');
        $headers = ['Idempotency-Key' => 'delete-1'];

        $this->as($here)->deleteAccount(self::OLD, $headers)->assertOk();

        $this->as($here)->deleteAccount(self::OLD, $headers)->assertUnauthorized();
    }
}
