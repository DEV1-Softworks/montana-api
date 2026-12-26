<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Profile;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PublicLinkTest extends TestCase
{
    use RefreshDatabase;

    private const TOKEN = '/^[a-z0-9]{32}$/';

    private Tournament $tournament;

    private User $responsible;

    private Team $rex;

    private Team $halcones;

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible')->state(['league_name' => 'Liga Norte']))
            ->create([
                'tournament_name' => 'Apertura 2027',
                'description' => 'Torneo de liga.',
                'rules_url' => 'https://example.com/reglamento.pdf',
                'start_date' => '2027-01-16',
                'format' => TournamentFormat::SingleRoundRobin,
            ]);
        [$this->rex, $this->halcones] = Team::factory()
            ->count(2)
            ->sequence(['team_name' => 'Team Rex'], ['team_name' => 'Halcones'])
            ->create()
            ->all();
    }

    private function linkUrl(?Tournament $tournament = null): string
    {
        return '/api/v1/tournaments/'.($tournament ?? $this->tournament)->id.'/public-link';
    }

    private function publicUrl(string $token): string
    {
        return "/api/v1/public/tournaments/{$token}";
    }

    /** Shares the tournament as its league's responsible user, and returns its token. */
    private function share(): string
    {
        Sanctum::actingAs($this->responsible);

        return $this->putJson($this->linkUrl())->assertOk()->json('data.public_token');
    }

    /** Whoever opens a link is nobody to the API. */
    private function signOut(): void
    {
        $this->app['auth']->forgetGuards();
    }

    /** Team Rex 3–1 Halcones. */
    private function playedMatch(): Fixture
    {
        return $this->tournament->fixtures()->create([
            'round' => 1,
            'home_team_id' => $this->rex->id,
            'away_team_id' => $this->halcones->id,
            'match_date' => '2027-01-16',
            'match_time' => '18:30',
            'field_name' => 'Cancha 2',
            'home_score' => 3,
            'away_score' => 1,
        ]);
    }

    // Sharing

    public function test_a_tournament_has_no_public_link_until_it_is_shared(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments")
            ->assertOk()
            ->assertJsonPath('data.0.public_token', null);
    }

    public function test_the_responsible_user_shares_the_tournament(): void
    {
        Sanctum::actingAs($this->responsible);

        $response = $this->putJson($this->linkUrl())
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Enlace público activado correctamente.']);

        $token = $this->tournament->refresh()->public_token;

        $this->assertMatchesRegularExpression(self::TOKEN, $token);
        $response->assertJsonPath('data', $this->tournament->toArray());
    }

    public function test_anyone_signed_in_sees_the_link_of_a_shared_tournament(): void
    {
        $token = $this->share();
        Sanctum::actingAs(User::factory()->create());

        $this->getJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments")
            ->assertOk()
            ->assertJsonPath('data.0.public_token', $token);
    }

    public function test_sharing_again_keeps_the_same_link(): void
    {
        $token = $this->share();

        $this->assertSame($token, $this->share());
    }

    public function test_each_tournament_gets_its_own_link(): void
    {
        $other = Tournament::factory()->for($this->tournament->league)->create();
        Sanctum::actingAs($this->responsible);

        $this->assertNotSame($this->share(), $this->putJson($this->linkUrl($other))->json('data.public_token'));
    }

    public function test_changing_the_tournament_keeps_its_link(): void
    {
        $token = $this->share();

        $this->putJson("/api/v1/tournaments/{$this->tournament->id}", [
            'tournament_name' => 'Clausura 2027',
            'sport' => 1,
            'description' => 'Otro nombre.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-01-16',
            'format' => 1,
            // Never up to the request.
            'public_token' => str_repeat('a', 32),
        ])->assertOk();

        $this->assertSame($token, $this->tournament->refresh()->public_token);
    }

    public function test_a_tournament_is_never_created_shared(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->postJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments", [
            'tournament_name' => 'Clausura 2027',
            'sport' => 1,
            'description' => 'Nuevo.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-08-01',
            'format' => 1,
            'public_token' => str_repeat('a', 32),
        ])->assertOk()->assertJsonPath('data.public_token', null);
    }

    // Turning it off

    public function test_the_responsible_user_turns_the_link_off(): void
    {
        $token = $this->share();

        $this->deleteJson($this->linkUrl())
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Enlace público desactivado correctamente.']);

        $this->assertNull($this->tournament->refresh()->public_token);
        $this->signOut();
        $this->getJson($this->publicUrl($token))->assertNotFound();
    }

    public function test_turning_off_a_link_that_is_not_there_succeeds(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->deleteJson($this->linkUrl())->assertOk()->assertJson(['success' => true]);
    }

    public function test_sharing_again_after_turning_it_off_makes_a_new_link(): void
    {
        $old = $this->share();
        $this->deleteJson($this->linkUrl())->assertOk();

        $new = $this->share();

        $this->assertNotSame($old, $new);
        $this->signOut();
        $this->getJson($this->publicUrl($old))->assertNotFound();
        $this->getJson($this->publicUrl($new))->assertOk();
    }

    // Who may

    /**
     * @return array<string, array{0: string}>
     */
    public static function changes(): array
    {
        return ['share' => ['PUT'], 'turn off' => ['DELETE']];
    }

    #[DataProvider('changes')]
    public function test_changing_the_link_requires_authentication(string $method): void
    {
        $this->json($method, $this->linkUrl())->assertUnauthorized();

        $this->assertNull($this->tournament->refresh()->public_token);
    }

    #[DataProvider('changes')]
    public function test_nobody_else_changes_the_link(string $method): void
    {
        $token = $this->share();
        Sanctum::actingAs(User::factory()->create());

        $this->json($method, $this->linkUrl())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede compartir sus torneos.']);

        $this->assertSame($token, $this->tournament->refresh()->public_token);
    }

    #[DataProvider('changes')]
    public function test_the_link_of_an_unknown_tournament_returns_404(string $method): void
    {
        Sanctum::actingAs($this->responsible);

        $this->json($method, '/api/v1/tournaments/999/public-link')
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    #[DataProvider('changes')]
    public function test_the_link_of_a_deleted_tournament_returns_404(string $method): void
    {
        Sanctum::actingAs($this->responsible);
        $this->tournament->delete();

        $this->json($method, $this->linkUrl())->assertNotFound();
    }

    #[DataProvider('changes')]
    public function test_the_link_of_a_tournament_whose_league_was_deleted_returns_404(string $method): void
    {
        Sanctum::actingAs($this->responsible);
        $this->tournament->league->delete();

        $this->json($method, $this->linkUrl())->assertNotFound();
    }

    public function test_a_retried_share_answers_the_same_link(): void
    {
        Sanctum::actingAs($this->responsible);
        $headers = ['Idempotency-Key' => 'share-1'];

        $first = $this->putJson($this->linkUrl(), [], $headers)->assertOk()->json('data.public_token');

        $this->putJson($this->linkUrl(), [], $headers)->assertOk()->assertJsonPath('data.public_token', $first);
    }

    // Opening the link

    public function test_anyone_with_the_link_sees_the_tournament_without_an_account(): void
    {
        $match = $this->playedMatch();
        $token = $this->share();
        $this->signOut();

        $this->getJson($this->publicUrl($token))
            ->assertOk()
            ->assertExactJson([
                'success' => true,
                'data' => [
                    'tournament' => [
                        'tournament_name' => 'Apertura 2027',
                        'sport' => 1,
                        'description' => 'Torneo de liga.',
                        'rules_url' => 'https://example.com/reglamento.pdf',
                        'start_date' => '2027-01-16',
                        'format' => 1,
                        'branch' => null,
                        'group_count' => 1,
                        'yellow_card_limit' => 5,
                        'public_suspensions' => true,
                        'league_name' => 'Liga Norte',
                        'timezone' => 'America/Mexico_City',
                    ],
                    'fixtures' => [[
                        'id' => $match->id,
                        'tournament_id' => $this->tournament->id,
                        'round' => 1,
                        'group_number' => null,
                        'stage' => 1,
                        'bracket_position' => null,
                        'leg' => 0,
                        'match_date' => '2027-01-16',
                        'match_time' => '18:30',
                        'field_name' => 'Cancha 2',
                        'moved_at' => null,
                        'moved_from' => null,
                        'postponed_at' => null,
                        'home_score' => 3,
                        'away_score' => 1,
                        'home_penalties' => null,
                        'away_penalties' => null,
                        'no_show_team_id' => null,
                        'home_team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                        'away_team' => ['id' => $this->halcones->id, 'team_name' => 'Halcones'],
                    ]],
                    'standings' => [
                        [
                            'position' => 1,
                            'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                            'played' => 1, 'won' => 1, 'drawn' => 0, 'lost' => 0,
                            'score_for' => 3, 'score_against' => 1, 'score_difference' => 2,
                            'points' => 3,
                            'group_number' => null,
                        ],
                        [
                            'position' => 2,
                            'team' => ['id' => $this->halcones->id, 'team_name' => 'Halcones'],
                            'played' => 1, 'won' => 0, 'drawn' => 0, 'lost' => 1,
                            'score_for' => 1, 'score_against' => 3, 'score_difference' => -2,
                            'points' => 0,
                            'group_number' => null,
                        ],
                    ],
                    'suspended' => [],
                ],
            ]);
    }

    public function test_a_shared_tournament_without_matches_is_empty(): void
    {
        $token = $this->share();
        $this->signOut();

        $this->getJson($this->publicUrl($token))
            ->assertOk()
            ->assertJsonPath('data.fixtures', [])
            ->assertJsonPath('data.standings', [])
            ->assertJsonPath('data.suspended', []);
    }

    public function test_the_link_shows_nothing_of_the_players_who_are_not_suspended(): void
    {
        $scorer = User::factory()->create(['name' => 'Goleadora Secreta']);
        $this->rex->members()->create(['user_id' => $scorer->id]);
        $this->playedMatch()->players()->create(['team_id' => $this->rex->id, 'user_id' => $scorer->id, 'scores' => 2]);
        $token = $this->share();
        $this->signOut();

        $body = $this->getJson($this->publicUrl($token))->assertOk()->getContent();

        $this->assertStringNotContainsString('Goleadora', $body);
        $this->assertStringNotContainsString('has_stats', $body);
        $this->assertStringNotContainsString($this->responsible->email, $body);
        $this->assertStringNotContainsString('public_token', $body);
    }

    /**
     * Team Rex's next match, still to be played: without one, nobody has
     * a match to miss.
     */
    private function matchToPlay(): Fixture
    {
        return $this->tournament->fixtures()->create([
            'round' => 2,
            'home_team_id' => $this->halcones->id,
            'away_team_id' => $this->rex->id,
            'match_date' => '2027-01-23',
        ]);
    }

    public function test_the_link_shows_who_is_suspended_by_name_alone(): void
    {
        $beto = User::factory()->create(['name' => 'beto99', 'email' => 'beto@secreto.test']);
        $carla = User::factory()->create(['name' => 'carla7', 'email' => 'carla@secreto.test']);
        Profile::factory()->for($carla)->create(['first_name' => 'Carla', 'last_name' => 'Ruiz', 'phone' => '8112345678']);
        $this->rex->members()->createMany([['user_id' => $beto->id], ['user_id' => $carla->id]]);
        $played = $this->playedMatch();
        $played->players()->create(['team_id' => $this->rex->id, 'user_id' => $beto->id, 'scores' => 2, 'red_card' => true]);
        $played->players()->create(['team_id' => $this->rex->id, 'user_id' => $carla->id, 'yellow_cards' => 2]);
        $this->matchToPlay();
        $token = $this->share();
        $this->signOut();

        $response = $this->getJson($this->publicUrl($token))->assertOk();

        $response->assertJsonPath('data.suspended', [
            [
                'player' => ['name' => 'beto99'],
                'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                'matches' => 1,
                'reasons' => ['sent_off'],
            ],
            [
                'player' => ['name' => 'Carla Ruiz'],
                'team' => ['id' => $this->rex->id, 'team_name' => 'Team Rex'],
                'matches' => 1,
                'reasons' => ['sent_off'],
            ],
        ]);

        // Nothing else of them: who they are in the app, how to reach
        // them, or what they did in the match.
        $body = $response->getContent();
        $this->assertStringNotContainsString('secreto.test', $body);
        // A player with a profile goes by it: their account's name stays in.
        $this->assertStringNotContainsString('carla7', $body);
        $this->assertStringNotContainsString('8112345678', $body);
        $this->assertStringNotContainsString('user_id', $body);
        $this->assertStringNotContainsString('scores', $body);
        $this->assertStringNotContainsString('yellow_cards', $body);
        $this->assertStringNotContainsString('red_card', $body);
        $this->assertStringNotContainsString('has_stats', $body);
    }

    public function test_the_link_lists_only_the_players_who_miss_a_match_still_to_be_played(): void
    {
        $beto = User::factory()->create(['name' => 'Beto']);
        $carla = User::factory()->create(['name' => 'Carla']);
        $this->rex->members()->createMany([['user_id' => $beto->id], ['user_id' => $carla->id]]);
        $played = $this->playedMatch();
        $played->players()->create(['team_id' => $this->rex->id, 'user_id' => $beto->id, 'red_card' => true]);
        // A single yellow card suspends nobody.
        $played->players()->create(['team_id' => $this->rex->id, 'user_id' => $carla->id, 'yellow_cards' => 1]);
        $token = $this->share();
        $this->signOut();

        // No match left to miss it in.
        $this->getJson($this->publicUrl($token))->assertOk()->assertJsonPath('data.suspended', []);

        $next = $this->matchToPlay();
        $this->getJson($this->publicUrl($token))
            ->assertOk()
            ->assertJsonCount(1, 'data.suspended')
            ->assertJsonPath('data.suspended.0.player.name', 'Beto');

        // Missed: the suspension is over.
        $next->update(['home_score' => 0, 'away_score' => 0]);
        $this->getJson($this->publicUrl($token))->assertOk()->assertJsonPath('data.suspended', []);
    }

    public function test_the_link_of_an_american_football_tournament_never_lists_suspended_players(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        $beto = User::factory()->create(['name' => 'Beto']);
        $this->rex->members()->create(['user_id' => $beto->id]);
        // Cards that got there somehow: the API never keeps them for it.
        $this->playedMatch()->players()->create(['team_id' => $this->rex->id, 'user_id' => $beto->id, 'yellow_cards' => 2, 'red_card' => true]);
        $this->matchToPlay();
        $token = $this->share();
        $this->signOut();

        $body = $this->getJson($this->publicUrl($token))
            ->assertOk()
            ->assertJsonPath('data.tournament.sport', Sport::AmericanFootball->value)
            ->assertJsonPath('data.tournament.yellow_card_limit', null)
            ->assertJsonPath('data.suspended', [])
            ->getContent();

        $this->assertStringNotContainsString('Beto', $body);
    }

    public function test_the_link_tells_the_tournaments_limit_of_yellow_cards(): void
    {
        $token = $this->share();
        $this->tournament->update(['yellow_card_limit' => null]);
        $this->signOut();
        $this->getJson($this->publicUrl($token))->assertOk()->assertJsonPath('data.tournament.yellow_card_limit', null);

        $this->tournament->update(['yellow_card_limit' => 3]);
        $this->getJson($this->publicUrl($token))->assertOk()->assertJsonPath('data.tournament.yellow_card_limit', 3);
    }

    public function test_opening_the_link_takes_few_queries_with_players_suspended(): void
    {
        $players = User::factory()->count(6)->create();
        $this->rex->members()->createMany($players->map(fn (User $player): array => ['user_id' => $player->id])->all());
        $played = $this->playedMatch();
        $players->each(fn (User $player) => $played->players()->create(['team_id' => $this->rex->id, 'user_id' => $player->id, 'red_card' => true]));
        $this->matchToPlay();
        $token = $this->share();
        $this->signOut();

        $queries = 0;
        DB::listen(function () use (&$queries): void {
            $queries++;
        });

        $this->getJson($this->publicUrl($token))->assertOk()->assertJsonCount(6, 'data.suspended');

        $this->assertLessThanOrEqual(16, $queries);
    }

    // Keeping the suspended players' names off the link

    private function suspendedUrl(?Tournament $tournament = null): string
    {
        return '/api/v1/tournaments/'.($tournament ?? $this->tournament)->id.'/public-suspensions';
    }

    /** Beto, of Team Rex, sent off in a match played, with one left to miss. */
    private function betoIsSuspended(): User
    {
        $beto = User::factory()->create(['name' => 'Beto']);
        $this->rex->members()->create(['user_id' => $beto->id]);
        $this->playedMatch()->players()->create(['team_id' => $this->rex->id, 'user_id' => $beto->id, 'red_card' => true]);
        $this->matchToPlay();

        return $beto;
    }

    public function test_a_tournament_names_the_suspended_players_until_told_not_to(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->getJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments")
            ->assertOk()
            ->assertJsonPath('data.0.public_suspensions', true);

        $this->postJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments", [
            'tournament_name' => 'Clausura 2027',
            'sport' => Sport::Soccer->value,
            'description' => 'Torneo de liga.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-07-10',
            'format' => TournamentFormat::SingleRoundRobin->value,
        ])->assertOk()->assertJsonPath('data.public_suspensions', true);
    }

    public function test_the_responsible_user_keeps_the_suspended_players_off_the_link(): void
    {
        $this->betoIsSuspended();
        $token = $this->share();

        $this->deleteJson($this->suspendedUrl())
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El enlace público ya no muestra a los jugadores suspendidos.']);

        $this->assertFalse($this->tournament->refresh()->public_suspensions);
        $this->getJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments")
            ->assertOk()
            ->assertJsonPath('data.0.public_suspensions', false);

        $this->signOut();
        $body = $this->getJson($this->publicUrl($token))
            ->assertOk()
            ->assertJsonPath('data.tournament.public_suspensions', false)
            ->assertJsonPath('data.suspended', [])
            // The rule is the tournament's, and no player's.
            ->assertJsonPath('data.tournament.yellow_card_limit', 5)
            ->assertJsonCount(2, 'data.fixtures')
            ->assertJsonCount(2, 'data.standings')
            ->getContent();

        $this->assertStringNotContainsString('Beto', $body);
    }

    public function test_the_responsible_user_has_the_link_name_them_again(): void
    {
        $this->betoIsSuspended();
        $token = $this->share();
        $this->deleteJson($this->suspendedUrl())->assertOk();

        $this->putJson($this->suspendedUrl())
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'El enlace público muestra a los jugadores suspendidos.']);

        $this->assertTrue($this->tournament->refresh()->public_suspensions);
        $this->signOut();
        $this->getJson($this->publicUrl($token))
            ->assertOk()
            ->assertJsonPath('data.tournament.public_suspensions', true)
            ->assertJsonPath('data.suspended.0.player.name', 'Beto');
    }

    public function test_saying_it_twice_changes_nothing(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->putJson($this->suspendedUrl())->assertOk();
        $this->assertTrue($this->tournament->refresh()->public_suspensions);

        $this->deleteJson($this->suspendedUrl())->assertOk();
        $this->deleteJson($this->suspendedUrl())->assertOk();
        $this->assertFalse($this->tournament->refresh()->public_suspensions);
    }

    public function test_it_is_settled_before_the_tournament_is_shared_and_outlives_its_links(): void
    {
        $this->betoIsSuspended();
        Sanctum::actingAs($this->responsible);

        // Before anyone has a link: it doesn't make one.
        $this->deleteJson($this->suspendedUrl())->assertOk();
        $this->assertNull($this->tournament->refresh()->public_token);

        $first = $this->share();
        $this->deleteJson($this->linkUrl())->assertOk();
        $second = $this->share();

        $this->assertNotSame($first, $second);
        $this->signOut();
        $this->getJson($this->publicUrl($second))
            ->assertOk()
            ->assertJsonPath('data.tournament.public_suspensions', false)
            ->assertJsonPath('data.suspended', []);
    }

    public function test_the_ones_signed_in_see_who_is_suspended_all_the_same(): void
    {
        $beto = $this->betoIsSuspended();
        Sanctum::actingAs($this->responsible);
        $this->deleteJson($this->suspendedUrl())->assertOk();

        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/stats")
            ->assertOk()
            ->assertJsonPath('data.suspended.0.player.id', $beto->id);
        $this->getJson("/api/v1/teams/{$this->rex->id}/suspensions")
            ->assertOk()
            ->assertJsonPath('data.0.player.id', $beto->id);

        Sanctum::actingAs($beto);
        $this->getJson('/api/v1/user/suspensions')->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_changing_the_tournament_leaves_it_as_it_was(): void
    {
        Sanctum::actingAs($this->responsible);
        $this->deleteJson($this->suspendedUrl())->assertOk();

        // Not a field of the tournament: what the form sends doesn't reach it.
        $this->putJson("/api/v1/tournaments/{$this->tournament->id}", [
            'tournament_name' => 'Apertura 2027 (varonil)',
            'sport' => Sport::Soccer->value,
            'description' => 'Torneo de liga.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-01-16',
            'format' => TournamentFormat::SingleRoundRobin->value,
            'public_suspensions' => true,
        ])->assertOk();

        $this->assertFalse($this->tournament->refresh()->public_suspensions);
        $this->assertSame('Apertura 2027 (varonil)', $this->tournament->tournament_name);
    }

    public function test_a_tournament_is_never_created_without_them(): void
    {
        Sanctum::actingAs($this->responsible);

        $this->postJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments", [
            'tournament_name' => 'Clausura 2027',
            'sport' => Sport::Soccer->value,
            'description' => 'Torneo de liga.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-07-10',
            'format' => TournamentFormat::SingleRoundRobin->value,
            'public_suspensions' => false,
        ])->assertOk()->assertJsonPath('data.public_suspensions', true);
    }

    public function test_hiding_them_saves_working_them_out(): void
    {
        $this->betoIsSuspended();
        $token = $this->share();
        $count = function () use ($token): int {
            $queries = 0;
            DB::listen(function () use (&$queries): void {
                $queries++;
            });
            $this->getJson($this->publicUrl($token))->assertOk();
            DB::getEventDispatcher()->forget('Illuminate\Database\Events\QueryExecuted');

            return $queries;
        };

        $this->signOut();
        $shown = $count();
        Sanctum::actingAs($this->responsible);
        $this->deleteJson($this->suspendedUrl())->assertOk();
        $this->signOut();

        $this->assertLessThan($shown, $count());
    }

    public function test_american_football_has_nobody_to_name_or_to_hide(): void
    {
        $this->tournament->update(['sport' => Sport::AmericanFootball]);
        Sanctum::actingAs($this->responsible);

        foreach (['PUT', 'DELETE'] as $method) {
            $this->json($method, $this->suspendedUrl())
                ->assertConflict()
                ->assertExactJson(['success' => false, 'message' => 'En este deporte no hay suspensiones por tarjetas.']);
        }

        $this->assertTrue($this->tournament->refresh()->public_suspensions);
    }

    #[DataProvider('changes')]
    public function test_changing_whether_they_show_requires_authentication(string $method): void
    {
        $this->json($method, $this->suspendedUrl())->assertUnauthorized();

        $this->assertTrue($this->tournament->refresh()->public_suspensions);
    }

    #[DataProvider('changes')]
    public function test_nobody_else_changes_whether_they_show(string $method): void
    {
        $captain = User::factory()->create();
        $this->rex->update(['captain_user_id' => $captain->id]);
        Sanctum::actingAs($captain);

        $this->json($method, $this->suspendedUrl())
            ->assertForbidden()
            ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede cambiar lo que muestra el enlace público.']);

        $this->assertTrue($this->tournament->refresh()->public_suspensions);
    }

    #[DataProvider('changes')]
    public function test_whether_they_show_in_a_tournament_that_is_gone_returns_404(string $method): void
    {
        Sanctum::actingAs($this->responsible);

        $this->json($method, '/api/v1/tournaments/999/public-suspensions')
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);

        $other = Tournament::factory()->for(League::factory()->for($this->responsible, 'responsible'))->create();
        $other->league->delete();
        $this->json($method, $this->suspendedUrl($other))->assertNotFound();

        $this->tournament->delete();
        $this->json($method, $this->suspendedUrl())->assertNotFound();
    }

    public function test_a_retried_change_to_whether_they_show_is_made_once(): void
    {
        Sanctum::actingAs($this->responsible);
        $headers = ['Idempotency-Key' => 'hide-1'];

        $this->deleteJson($this->suspendedUrl(), [], $headers)->assertOk();
        // Shown again since: the retry of the old change doesn't undo it.
        $this->putJson($this->suspendedUrl())->assertOk();
        $this->deleteJson($this->suspendedUrl(), [], $headers)
            ->assertOk()
            ->assertJsonPath('message', 'El enlace público ya no muestra a los jugadores suspendidos.');

        $this->assertTrue($this->tournament->refresh()->public_suspensions);
    }

    public function test_the_link_opens_nothing_else(): void
    {
        $token = $this->share();
        $id = $this->tournament->id;
        $this->signOut();

        $this->getJson("/api/v1/tournaments/{$id}/fixtures")->assertUnauthorized();
        $this->getJson("/api/v1/tournaments/{$id}/stats")->assertUnauthorized();
        $this->getJson("/api/v1/tournaments/{$id}/fixtures?public_token={$token}")->assertUnauthorized();
    }

    public function test_someone_signed_in_opens_the_link_too(): void
    {
        $token = $this->share();
        Sanctum::actingAs(User::factory()->create());

        $this->getJson($this->publicUrl($token))->assertOk()->assertJsonPath('data.tournament.tournament_name', 'Apertura 2027');
    }

    public function test_a_link_nobody_shared_returns_404(): void
    {
        $this->share();
        $this->signOut();

        $this->getJson($this->publicUrl(str_repeat('a', 32)))
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function notTokens(): array
    {
        return [
            'an id' => ['1'],
            'too short' => [str_repeat('a', 31)],
            'too long' => [str_repeat('a', 33)],
            'capitals' => [str_repeat('A', 32)],
            'other characters' => [str_repeat('a', 31).'%'],
        ];
    }

    #[DataProvider('notTokens')]
    public function test_an_address_that_is_not_a_link_returns_404(string $token): void
    {
        $this->getJson($this->publicUrl($token))->assertNotFound();
    }

    public function test_a_tournament_that_is_not_shared_cannot_be_opened_by_guessing(): void
    {
        // An empty token never matches the tournaments without one.
        $this->getJson('/api/v1/public/tournaments/')->assertNotFound();
        $this->getJson('/api/v1/public/tournaments/null')->assertNotFound();
    }

    public function test_the_link_of_a_deleted_tournament_stops_working(): void
    {
        $token = $this->share();
        $this->tournament->delete();
        $this->signOut();

        $this->getJson($this->publicUrl($token))
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    public function test_the_link_of_a_tournament_whose_league_was_deleted_stops_working(): void
    {
        $token = $this->share();
        $this->tournament->league->delete();
        $this->signOut();

        $this->getJson($this->publicUrl($token))->assertNotFound();
    }

    public function test_opening_links_is_limited_like_the_rest_of_the_api(): void
    {
        $token = $this->share();
        $this->signOut();

        for ($i = 0; $i < 60; $i++) {
            $this->getJson($this->publicUrl($token))->assertOk();
        }

        $this->getJson($this->publicUrl($token))->assertTooManyRequests();
    }
}
