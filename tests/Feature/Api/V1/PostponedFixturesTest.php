<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Stage;
use App\Enums\TournamentFormat;
use App\Models\Fixture;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PostponedFixturesTest extends TestCase
{
    use RefreshDatabase;

    private const NOW = '2027-01-10T15:00:00.000000Z';

    private const MINE = '/api/v1/user/moved-fixtures';

    private const WAS = ['match_date' => '2027-01-16', 'match_time' => '18:30', 'field_name' => 'Cancha 2'];

    private Tournament $tournament;

    private User $responsible;

    /** Ana captains Team Rex, and Beto plays on it. */
    private User $ana;

    private User $beto;

    private Team $rex;

    private Team $halcones;

    /** Team Rex vs. Halcones on Saturday the 16th at 18:30, on Cancha 2. */
    private Fixture $fixture;

    protected function setUp(): void
    {
        parent::setUp();

        $this->travelTo(self::NOW);

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['tournament_name' => 'Apertura 2027', 'start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);
        [$this->ana, $this->beto] = User::factory()->count(2)->create()->all();
        $this->rex = Team::factory()->for($this->ana, 'captain')->create(['team_name' => 'Team Rex']);
        $this->halcones = Team::factory()->create(['team_name' => 'Halcones']);
        $this->rex->members()->create(['user_id' => $this->beto->id]);
        $this->fixture = $this->match($this->rex, $this->halcones, ['match_time' => '18:30', 'field_name' => 'Cancha 2']);

        Sanctum::actingAs($this->responsible);
    }

    /**
     * @param  array<string, mixed>  $fields
     */
    private function match(Team $home, Team $away, array $fields = [], ?Tournament $tournament = null): Fixture
    {
        return ($tournament ?? $this->tournament)->fixtures()->create([
            'round' => 1,
            'home_team_id' => $home->id,
            'away_team_id' => $away->id,
            'match_date' => '2027-01-16',
            ...$fields,
        ]);
    }

    private function url(?Fixture $fixture = null, string $rest = ''): string
    {
        $fixture ??= $this->fixture;

        return "/api/v1/tournaments/{$fixture->tournament_id}/fixtures/{$fixture->id}{$rest}";
    }

    /**
     * Postpones a match, as its league's responsible user.
     */
    private function postpone(?Fixture $fixture = null): TestResponse
    {
        Sanctum::actingAs($this->responsible);

        return $this->putJson($this->url($fixture, '/postponement'));
    }

    /**
     * Sets when and where a match is played, as its league's responsible user.
     */
    private function setMatch(?string $date, ?string $time, ?string $field, ?Fixture $fixture = null): TestResponse
    {
        Sanctum::actingAs($this->responsible);

        return $this->putJson($this->url($fixture), ['match_date' => $date, 'match_time' => $time, 'field_name' => $field])->assertOk();
    }

    /**
     * @return list<int>
     */
    private function mine(User $user): array
    {
        Sanctum::actingAs($user);

        return $this->getJson(self::MINE)->assertOk()->assertJson(['success' => true])->json('data.*.id');
    }

    // Postponing

    public function test_a_match_starts_without_being_postponed(): void
    {
        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/fixtures")
            ->assertOk()
            ->assertJsonPath('data.0.postponed_at', null);
    }

    public function test_the_responsible_user_postpones_a_match(): void
    {
        $this->postpone()
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Partido pospuesto correctamente.'])
            ->assertJsonPath('data.id', $this->fixture->id)
            ->assertJsonPath('data.postponed_at', self::NOW);

        $this->assertTrue($this->fixture->refresh()->isPostponed());
    }

    public function test_a_postponed_match_keeps_the_day_time_and_field_it_had(): void
    {
        $this->postpone()
            ->assertJsonPath('data.match_date', '2027-01-16')
            ->assertJsonPath('data.match_time', '18:30')
            ->assertJsonPath('data.field_name', 'Cancha 2')
            // It didn't move: it has nowhere to be yet.
            ->assertJsonPath('data.moved_at', null)
            ->assertJsonPath('data.moved_from', null);
    }

    public function test_the_answer_is_the_match_as_the_schedule_lists_it(): void
    {
        $answered = $this->postpone()->json('data');

        $listed = $this->getJson("/api/v1/tournaments/{$this->tournament->id}/fixtures")->json('data.0');

        $this->assertSame($listed, $answered);
        $this->assertSame(['id' => $this->rex->id, 'team_name' => 'Team Rex'], $answered['home_team']);
    }

    public function test_postponing_a_match_again_changes_nothing(): void
    {
        $this->postpone();
        $this->travel(2)->days();

        $this->postpone()->assertOk()->assertJsonPath('data.postponed_at', self::NOW);
    }

    public function test_a_match_whose_day_passed_can_still_be_postponed(): void
    {
        $this->travelTo('2027-02-01T15:00:00Z');

        $this->postpone()->assertOk()->assertJsonPath('data.postponed_at', '2027-02-01T15:00:00.000000Z');
    }

    public function test_a_playoff_match_can_be_postponed(): void
    {
        $final = $this->match($this->rex, $this->halcones, ['round' => 2, 'stage' => Stage::Final, 'bracket_position' => 1]);

        $this->postpone($final)->assertOk()->assertJsonPath('data.postponed_at', self::NOW);
    }

    public function test_a_moved_match_that_is_postponed_keeps_where_it_was_moved_from(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->travel(1)->days();

        $this->postpone()
            ->assertJsonPath('data.postponed_at', '2027-01-11T15:00:00.000000Z')
            ->assertJsonPath('data.moved_at', self::NOW)
            ->assertJsonPath('data.moved_from', self::WAS);
    }

    public function test_a_match_with_a_result_cannot_be_postponed(): void
    {
        $this->fixture->update(['home_score' => 2, 'away_score' => 1]);

        $this->postpone()
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El partido ya tiene resultado. Quítalo para poder posponerlo.']);

        $this->assertFalse($this->fixture->refresh()->isPostponed());
    }

    public function test_a_match_a_team_did_not_show_up_to_cannot_be_postponed(): void
    {
        $this->putJson($this->url(null, '/result'), ['no_show_team_id' => $this->halcones->id])->assertOk();

        $this->postpone()->assertConflict();
    }

    public function test_whether_a_match_is_postponed_is_never_up_to_a_change_of_day(): void
    {
        $this->putJson($this->url(), [...self::WAS, 'postponed_at' => self::NOW])
            ->assertOk()
            ->assertJsonPath('data.postponed_at', null);
    }

    // Who may

    public function test_postponing_requires_authentication(): void
    {
        $this->app['auth']->forgetGuards();

        $this->putJson($this->url(null, '/postponement'))->assertUnauthorized();
    }

    public function test_only_the_responsible_user_postpones(): void
    {
        foreach ([$this->ana, $this->beto, User::factory()->create()] as $user) {
            Sanctum::actingAs($user);

            $this->putJson($this->url(null, '/postponement'))
                ->assertForbidden()
                ->assertExactJson(['success' => false, 'message' => 'Solo el responsable de la liga puede modificar los partidos de sus torneos.']);
        }

        $this->assertFalse($this->fixture->refresh()->isPostponed());
    }

    public function test_postponing_a_match_that_does_not_exist_is_not_found(): void
    {
        $this->putJson("/api/v1/tournaments/{$this->tournament->id}/fixtures/999999/postponement")
            ->assertNotFound()
            ->assertExactJson(['success' => false, 'message' => 'Partido no encontrado.']);
    }

    public function test_a_match_is_postponed_through_its_own_tournament(): void
    {
        $other = Tournament::factory()->for($this->tournament->league)->create();

        $this->putJson("/api/v1/tournaments/{$other->id}/fixtures/{$this->fixture->id}/postponement")->assertNotFound();

        $this->assertFalse($this->fixture->refresh()->isPostponed());
    }

    public function test_postponing_in_a_deleted_tournament_is_not_found(): void
    {
        $url = $this->url(null, '/postponement');
        $this->tournament->delete();

        $this->putJson($url)->assertNotFound()->assertExactJson(['success' => false, 'message' => 'Torneo no encontrado.']);
    }

    public function test_the_address_takes_numbers_only(): void
    {
        $this->putJson("/api/v1/tournaments/{$this->tournament->id}/fixtures/abc/postponement")->assertNotFound();
    }

    // Results

    public function test_a_postponed_match_takes_no_result(): void
    {
        $this->postpone();

        foreach ([['home_score' => 2, 'away_score' => 1], ['no_show_team_id' => $this->halcones->id]] as $result) {
            $this->putJson($this->url(null, '/result'), $result)
                ->assertConflict()
                ->assertExactJson(['success' => false, 'message' => 'El partido está pospuesto. Reprográmalo antes de registrar su resultado.']);
        }

        $this->assertNull($this->fixture->refresh()->home_score);
    }

    public function test_once_it_has_a_day_again_it_takes_its_result(): void
    {
        $this->postpone();
        $this->setMatch('2027-01-30', '18:30', 'Cancha 2');

        $this->putJson($this->url(null, '/result'), ['home_score' => 2, 'away_score' => 1])->assertOk();

        $this->assertSame(2, $this->fixture->refresh()->home_score);
    }

    public function test_taking_the_result_away_from_a_postponed_match_succeeds(): void
    {
        $this->postpone();

        $this->deleteJson($this->url(null, '/result'))->assertOk();

        $this->assertTrue($this->fixture->refresh()->isPostponed());
    }

    public function test_a_postponed_match_keeps_the_standings_as_they_were(): void
    {
        $this->postpone();

        $this->getJson("/api/v1/tournaments/{$this->tournament->id}/standings")
            ->assertOk()
            ->assertJsonPath('data.0.played', 0)
            ->assertJsonPath('data.1.played', 0);
    }

    // Giving it a day again

    public function test_a_new_day_ends_the_postponement_and_moves_the_match(): void
    {
        $this->postpone();
        $this->travel(3)->days();

        $this->setMatch('2027-01-30', '18:30', 'Cancha 2')
            ->assertJsonPath('data.postponed_at', null)
            ->assertJsonPath('data.match_date', '2027-01-30')
            ->assertJsonPath('data.moved_at', '2027-01-13T15:00:00.000000Z')
            ->assertJsonPath('data.moved_from', self::WAS);
    }

    public function test_the_day_it_had_ends_the_postponement_and_moves_nothing(): void
    {
        $this->postpone();

        $this->setMatch('2027-01-16', '18:30', 'Cancha 2')
            ->assertJsonPath('data.postponed_at', null)
            ->assertJsonPath('data.moved_at', null)
            ->assertJsonPath('data.moved_from', null);

        $this->assertSame([], $this->mine($this->ana));
    }

    public function test_a_first_time_and_field_end_the_postponement_and_move_nothing(): void
    {
        $bare = $this->match($this->halcones, $this->rex, ['round' => 2]);
        $this->postpone($bare);

        $this->setMatch('2027-01-16', '18:30', 'Cancha 2', $bare)
            ->assertJsonPath('data.postponed_at', null)
            ->assertJsonPath('data.moved_at', null);
    }

    public function test_back_on_the_day_it_was_moved_to_it_keeps_that_notice(): void
    {
        $this->setMatch('2027-01-17', '18:30', 'Cancha 2');
        $this->travel(1)->days();
        $this->postpone();

        $this->setMatch('2027-01-17', '18:30', 'Cancha 2')
            ->assertJsonPath('data.postponed_at', null)
            ->assertJsonPath('data.moved_at', self::NOW)
            ->assertJsonPath('data.moved_from', self::WAS);
    }

    public function test_it_can_be_postponed_again_which_is_news_again(): void
    {
        $this->postpone();
        $this->setMatch('2027-01-30', '18:30', 'Cancha 2');
        $this->travel(5)->days();

        $this->postpone()->assertJsonPath('data.postponed_at', '2027-01-15T15:00:00.000000Z');
    }

    // Wherever it is listed

    public function test_a_postponed_match_says_so_wherever_it_is_listed(): void
    {
        $this->postpone();
        $token = $this->putJson("/api/v1/tournaments/{$this->tournament->id}/public-link")->json('data.public_token');

        foreach ([
            "/api/v1/tournaments/{$this->tournament->id}/fixtures" => 'data.0',
            "/api/v1/teams/{$this->rex->id}/fixtures" => 'data.0',
            "/api/v1/public/tournaments/{$token}" => 'data.fixtures.0',
        ] as $url => $path) {
            $this->getJson($url)
                ->assertOk()
                ->assertJsonPath("{$path}.postponed_at", self::NOW)
                ->assertJsonPath("{$path}.match_date", '2027-01-16');
        }
    }

    // What its teams are told

    public function test_its_captains_and_players_are_told(): void
    {
        $this->postpone();

        $this->assertSame([$this->fixture->id], $this->mine($this->ana));
        $this->assertSame([$this->fixture->id], $this->mine($this->beto));
        $this->assertSame([$this->fixture->id], $this->mine($this->halcones->captain));
    }

    public function test_they_are_told_with_its_tournament(): void
    {
        $this->postpone();
        Sanctum::actingAs($this->ana);

        $this->getJson(self::MINE)
            ->assertOk()
            ->assertJsonPath('data.0.postponed_at', self::NOW)
            ->assertJsonPath('data.0.moved_at', null)
            ->assertJsonPath('data.0.tournament.tournament_name', 'Apertura 2027');
    }

    public function test_nobody_else_is_told(): void
    {
        $this->postpone();

        $this->assertSame([], $this->mine(User::factory()->create()));
        $this->assertSame([], $this->mine($this->responsible));
    }

    public function test_it_is_news_until_it_is_played_whenever_its_day_was(): void
    {
        $this->postpone();

        $this->travelTo('2027-03-01T12:00:00Z');
        $this->assertSame([$this->fixture->id], $this->mine($this->ana));

        // By then it has a day again, and a result.
        $this->fixture->forceFill(['postponed_at' => null, 'home_score' => 2, 'away_score' => 1])->save();
        $this->assertSame([], $this->mine($this->ana));
    }

    public function test_once_it_has_a_new_day_it_is_told_as_a_move(): void
    {
        $this->postpone();
        $this->setMatch('2027-01-30', '18:30', 'Cancha 2');
        Sanctum::actingAs($this->ana);

        $this->getJson(self::MINE)
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.postponed_at', null)
            ->assertJsonPath('data.0.moved_from', self::WAS);
    }

    public function test_the_latest_change_comes_first_moved_or_postponed(): void
    {
        $second = $this->match($this->halcones, $this->rex, ['round' => 2, 'match_date' => '2027-01-23']);
        $third = $this->match($this->rex, Team::factory()->create(), ['round' => 3, 'match_date' => '2027-01-30']);

        $this->setMatch('2027-01-24', null, null, $second);
        $this->travel(1)->hours();
        $this->postpone();
        $this->travel(1)->hours();
        $this->setMatch('2027-01-31', null, null, $third);

        $this->assertSame([$third->id, $this->fixture->id, $second->id], $this->mine($this->ana));

        // A match that had moved and is then postponed counts from the postponement.
        $this->travel(1)->hours();
        $this->postpone($second);

        $this->assertSame([$second->id, $third->id, $this->fixture->id], $this->mine($this->ana));
    }

    public function test_someone_dropped_from_the_team_is_no_longer_told(): void
    {
        $this->postpone();
        $this->rex->members()->where('user_id', $this->beto->id)->delete();

        $this->assertSame([], $this->mine($this->beto));
    }

    public function test_postponed_matches_of_deleted_teams_and_tournaments_are_left_out(): void
    {
        $gone = Tournament::factory()->create();
        $this->match($this->rex, $this->halcones, [], $gone)->forceFill(['postponed_at' => now()])->save();
        $this->postpone();

        $gone->delete();
        $this->assertSame([$this->fixture->id], $this->mine($this->ana));

        $this->rex->delete();
        $this->assertSame([], $this->mine($this->ana));
        $this->assertSame([$this->fixture->id], $this->mine($this->halcones->captain));
    }
}
