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
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * A tournament's groups. It has one unless it says otherwise: every team
 * plays every other. With more, the app draws which team goes in which,
 * the responsible user of its league may move them, each group plays
 * among its own and has its table, and the playoffs take from all.
 */
class TournamentGroupsTest extends TestCase
{
    use RefreshDatabase;

    private User $responsible;

    private Tournament $tournament;

    /** @var list<Team> */
    private array $teams = [];

    protected function setUp(): void
    {
        parent::setUp();

        $this->responsible = User::factory()->create();
        $this->tournament = Tournament::factory()
            ->for(League::factory()->for($this->responsible, 'responsible'))
            ->create(['tournament_name' => 'Apertura 2027', 'start_date' => '2027-01-16', 'format' => TournamentFormat::SingleRoundRobin]);

        Sanctum::actingAs($this->responsible);
    }

    private function url(string $rest = ''): string
    {
        return "/api/v1/tournaments/{$this->tournament->id}{$rest}";
    }

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function payload(array $overrides = []): array
    {
        return [
            'tournament_name' => 'Apertura 2027',
            'sport' => 1,
            'description' => 'Torneo de liga.',
            'rules_url' => 'https://example.com/reglamento.pdf',
            'start_date' => '2027-01-16',
            'format' => 1,
            ...$overrides,
        ];
    }

    /**
     * Makes the tournament one of this many groups, with these teams in
     * each: "Equipo A1", "Equipo A2"... in the first, and so on. Null for
     * teams without a group.
     *
     * @param  list<int|null>  $sizes  how many teams each group has; a last null entry isn't allowed, use $unplaced
     */
    private function withGroups(array $sizes, int $unplaced = 0): void
    {
        $this->tournament->update(['group_count' => count($sizes)]);

        foreach ($sizes as $index => $size) {
            for ($number = 1; $number <= $size; $number++) {
                $this->enter('Equipo '.chr(65 + $index).$number, $index + 1);
            }
        }

        for ($number = 1; $number <= $unplaced; $number++) {
            $this->enter('Equipo sin grupo '.$number, null);
        }
    }

    private function enter(string $name, ?int $group): Team
    {
        $team = Team::factory()->create(['team_name' => $name]);
        $this->tournament->teamEntries()->create(['team_id' => $team->id, 'group_number' => $group]);
        $this->teams[] = $team;

        return $team;
    }

    private function team(string $name): Team
    {
        return collect($this->teams)->firstOrFail('team_name', $name);
    }

    /**
     * The teams of each group by name, as the tournament's list has them.
     * Under 0, the ones without a group.
     *
     * @return array<int, list<string>>
     */
    private function teamsByGroup(): array
    {
        return collect($this->getJson($this->url('/teams'))->assertOk()->json('data'))
            ->groupBy(fn (array $team): int => $team['group_number'] ?? 0)
            ->map(fn ($teams) => $teams->pluck('team_name')->all())
            ->sortKeys()
            ->all();
    }

    private function generate(): TestResponse
    {
        return $this->postJson($this->url('/fixtures'));
    }

    /** Gives every regular match a result: the home team wins by its id's worth, so no two teams are level. */
    private function playAll(): void
    {
        foreach ($this->tournament->fixtures()->regular()->get() as $fixture) {
            $fixture->update(['home_score' => 10 + $fixture->home_team_id, 'away_score' => 0]);
        }
    }

    // How many groups

    public function test_a_tournament_has_one_group_unless_it_says_otherwise(): void
    {
        $league = $this->tournament->league_id;

        $this->postJson("/api/v1/leagues/{$league}/tournaments", $this->payload(['tournament_name' => 'Uno']))
            ->assertOk()
            ->assertJsonPath('data.group_count', 1);
        $this->postJson("/api/v1/leagues/{$league}/tournaments", $this->payload(['tournament_name' => 'Tres', 'group_count' => 3]))
            ->assertOk()
            ->assertJsonPath('data.group_count', 3);

        $this->assertSame(
            ['Apertura 2027' => 1, 'Uno' => 1, 'Tres' => 3],
            collect($this->getJson("/api/v1/leagues/{$league}/tournaments")->json('data'))->pluck('group_count', 'tournament_name')->all(),
        );
    }

    #[DataProvider('badCountProvider')]
    public function test_the_number_of_groups_goes_from_one_to_eight(mixed $count, string $message): void
    {
        $expected = ['success' => false, 'error' => ['group_count' => [$message]]];

        $this->postJson("/api/v1/leagues/{$this->tournament->league_id}/tournaments", $this->payload(['group_count' => $count]))
            ->assertBadRequest()
            ->assertExactJson($expected);
        $this->putJson($this->url(), $this->payload(['group_count' => $count]))->assertBadRequest()->assertExactJson($expected);

        $this->assertSame(1, $this->tournament->refresh()->group_count);
        $this->assertSame(1, Tournament::count());
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badCountProvider(): array
    {
        return [
            'none' => [0, 'El campo número de grupos debe estar entre 1 y 8.'],
            'too many' => [9, 'El campo número de grupos debe estar entre 1 y 8.'],
            'a word' => ['dos', 'El campo número de grupos debe ser un número entero.'],
            'nothing' => [null, 'El campo número de grupos debe ser un número entero.'],
        ];
    }

    public function test_the_number_of_groups_changes_and_stays_when_a_change_does_not_say(): void
    {
        $this->putJson($this->url(), $this->payload(['group_count' => 8]))->assertOk();
        $this->assertSame(8, $this->tournament->refresh()->group_count);

        $this->putJson($this->url(), $this->payload(['tournament_name' => 'Clausura']))->assertOk();
        $this->assertSame(8, $this->tournament->refresh()->group_count);
    }

    public function test_the_number_of_groups_stays_while_the_tournament_has_fixtures(): void
    {
        $this->withGroups([2, 2]);
        $this->generate()->assertOk();

        $this->putJson($this->url(), $this->payload(['group_count' => 1]))
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => [
                'group_count' => ['El torneo ya tiene partidos. Elimínalos para poder cambiar el número de grupos.'],
            ]]);
        $this->assertSame(2, $this->tournament->refresh()->group_count);

        // The same number is no change.
        $this->putJson($this->url(), $this->payload(['group_count' => 2]))->assertOk();
    }

    public function test_with_fewer_groups_the_teams_of_the_ones_that_go_are_left_without_one(): void
    {
        $this->withGroups([2, 2, 2]);

        $this->putJson($this->url(), $this->payload(['group_count' => 2]))->assertOk();

        $this->assertSame(
            [0 => ['Equipo C1', 'Equipo C2'], 1 => ['Equipo A1', 'Equipo A2'], 2 => ['Equipo B1', 'Equipo B2']],
            $this->teamsByGroup(),
        );

        // With more, everyone stays where they were.
        $this->putJson($this->url(), $this->payload(['group_count' => 4]))->assertOk();

        $this->assertSame([0, 1, 2], array_keys($this->teamsByGroup()));
    }

    public function test_back_to_one_group_nobody_has_a_group(): void
    {
        $this->withGroups([2, 2]);

        $this->putJson($this->url(), $this->payload(['group_count' => 1]))->assertOk();

        $this->assertSame([0], array_keys($this->teamsByGroup()));
        $this->assertSame(0, $this->tournament->teamEntries()->whereNotNull('group_number')->count());
    }

    // The teams' groups

    public function test_a_team_starts_without_a_group(): void
    {
        $this->withGroups([2, 2]);
        $team = Team::factory()->create(['team_name' => 'Nuevo']);

        $this->postJson($this->url('/teams'), ['team_id' => $team->id])->assertOk();

        $this->assertSame(['Nuevo'], $this->teamsByGroup()[0]);
    }

    public function test_anyone_signed_in_sees_each_teams_group(): void
    {
        $this->withGroups([1, 1], unplaced: 1);
        Sanctum::actingAs(User::factory()->create());

        $this->getJson($this->url('/teams'))->assertOk()->assertJson(['data' => [
            ['team_name' => 'Equipo A1', 'group_number' => 1],
            ['team_name' => 'Equipo B1', 'group_number' => 2],
            ['team_name' => 'Equipo sin grupo 1', 'group_number' => null],
        ]]);
    }

    // The draw

    public function test_the_draw_shares_every_team_out_as_evenly_as_they_go(): void
    {
        $this->withGroups([7, 0, 0]);

        $response = $this->putJson($this->url('/groups'))
            ->assertOk()
            ->assertJson(['success' => true, 'message' => 'Grupos sorteados correctamente.'])
            ->assertJsonCount(7, 'data');

        // As the list of teams has them.
        $this->assertSame($this->getJson($this->url('/teams'))->json('data'), $response->json('data'));
        $this->assertSame([1 => 3, 2 => 2, 3 => 2], array_map(count(...), $this->teamsByGroup()));
    }

    public function test_every_draw_is_a_new_one(): void
    {
        $this->withGroups([8, 0]);
        $draws = [];

        for ($draw = 0; $draw < 10; $draw++) {
            $this->putJson($this->url('/groups'))->assertOk();
            $groups = $this->teamsByGroup();
            $this->assertSame([4, 4], [count($groups[1]), count($groups[2])]);
            $draws[] = implode(',', $groups[1]);
        }

        // Ten draws of 70 possible ones don't all come out alike.
        $this->assertGreaterThan(1, count(array_unique($draws)));
    }

    public function test_the_draw_leaves_deleted_teams_out(): void
    {
        $this->withGroups([4, 0]);
        $this->team('Equipo A1')->delete();

        $this->putJson($this->url('/groups'))->assertOk()->assertJsonCount(3, 'data');

        $this->assertSame([2, 1], array_values(array_map(count(...), $this->teamsByGroup())));
    }

    public function test_a_tournament_of_one_group_has_nothing_to_draw_or_move(): void
    {
        $team = $this->enter('Equipo 1', null);
        $expected = ['success' => false, 'message' => 'El torneo es de un solo grupo. Elige cuántos grupos tiene para poder armarlos.'];

        $this->putJson($this->url('/groups'))->assertConflict()->assertExactJson($expected);
        $this->putJson($this->url("/teams/{$team->id}/group"), ['group_number' => 1])->assertConflict()->assertExactJson($expected);

        $this->assertNull($this->tournament->teamEntries()->value('group_number'));
    }

    public function test_the_groups_stay_while_the_tournament_has_fixtures(): void
    {
        $this->withGroups([2, 2]);
        $this->generate()->assertOk();
        $before = $this->teamsByGroup();
        $expected = ['success' => false, 'message' => 'El torneo ya tiene partidos. Elimínalos para poder cambiar los grupos.'];

        $this->putJson($this->url('/groups'))->assertConflict()->assertExactJson($expected);
        $this->putJson($this->url('/teams/'.$this->team('Equipo A1')->id.'/group'), ['group_number' => 2])->assertConflict()->assertExactJson($expected);

        $this->assertSame($before, $this->teamsByGroup());
    }

    public function test_only_the_leagues_responsible_user_draws_and_moves(): void
    {
        $this->withGroups([2, 2]);
        $before = $this->teamsByGroup();
        Sanctum::actingAs(User::factory()->create());
        $expected = ['success' => false, 'message' => 'Solo el responsable de la liga puede armar los grupos de sus torneos.'];

        $this->putJson($this->url('/groups'))->assertForbidden()->assertExactJson($expected);
        // Turned away before their input is even checked.
        $this->putJson($this->url('/teams/'.$this->team('Equipo A1')->id.'/group'), ['group_number' => 99])->assertForbidden()->assertExactJson($expected);

        $this->assertSame($before, $this->teamsByGroup());
    }

    public function test_a_tournament_that_is_not_there_has_no_groups(): void
    {
        $this->withGroups([2, 2]);
        $team = $this->team('Equipo A1')->id;
        $expected = ['success' => false, 'message' => 'Torneo no encontrado.'];

        $this->putJson('/api/v1/tournaments/999/groups')->assertNotFound()->assertExactJson($expected);
        $this->putJson("/api/v1/tournaments/999/teams/{$team}/group", ['group_number' => 1])->assertNotFound()->assertExactJson($expected);

        $this->tournament->league->delete();

        $this->putJson($this->url('/groups'))->assertNotFound()->assertExactJson($expected);
        $this->putJson($this->url("/teams/{$team}/group"), ['group_number' => 1])->assertNotFound()->assertExactJson($expected);
    }

    public function test_groups_need_a_session(): void
    {
        $this->withGroups([2, 2]);
        $this->app['auth']->forgetGuards();

        $this->putJson($this->url('/groups'))->assertUnauthorized();
        $this->putJson($this->url('/teams/'.$this->team('Equipo A1')->id.'/group'), ['group_number' => 2])->assertUnauthorized();
    }

    // Moving a team

    public function test_the_responsible_user_moves_a_team_to_another_group(): void
    {
        $this->withGroups([2, 2], unplaced: 1);

        $this->putJson($this->url('/teams/'.$this->team('Equipo A1')->id.'/group'), ['group_number' => 2])
            ->assertOk()
            ->assertExactJson(['success' => true, 'message' => 'Equipo cambiado de grupo correctamente.']);
        $this->putJson($this->url('/teams/'.$this->team('Equipo sin grupo 1')->id.'/group'), ['group_number' => 1])->assertOk();
        // Where it already is: nothing changes.
        $this->putJson($this->url('/teams/'.$this->team('Equipo B2')->id.'/group'), ['group_number' => 2])->assertOk();

        $this->assertSame(
            [1 => ['Equipo A2', 'Equipo sin grupo 1'], 2 => ['Equipo A1', 'Equipo B1', 'Equipo B2']],
            $this->teamsByGroup(),
        );
    }

    #[DataProvider('badGroupProvider')]
    public function test_a_team_moves_to_a_group_the_tournament_has(mixed $group, string $message): void
    {
        $this->withGroups([2, 2]);

        $this->putJson($this->url('/teams/'.$this->team('Equipo A1')->id.'/group'), ['group_number' => $group])
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['group_number' => [$message]]]);

        $this->assertSame(['Equipo A1', 'Equipo A2'], $this->teamsByGroup()[1]);
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badGroupProvider(): array
    {
        return [
            'none' => [null, 'El campo grupo es obligatorio.'],
            'zero' => [0, 'El campo grupo debe estar entre 1 y 2.'],
            'one it does not have' => [3, 'El campo grupo debe estar entre 1 y 2.'],
            'a letter' => ['B', 'El campo grupo debe ser un número entero.'],
        ];
    }

    public function test_only_a_team_of_the_tournament_moves(): void
    {
        $this->withGroups([2, 2]);
        $stranger = Team::factory()->create();
        $deleted = $this->team('Equipo A1');
        $deleted->delete();
        $expected = ['success' => false, 'message' => 'Ese equipo no está en el torneo.'];

        $this->putJson($this->url("/teams/{$stranger->id}/group"), ['group_number' => 2])->assertNotFound()->assertExactJson($expected);
        $this->putJson($this->url("/teams/{$deleted->id}/group"), ['group_number' => 2])->assertNotFound()->assertExactJson($expected);
        $this->putJson($this->url('/teams/999/group'), ['group_number' => 2])->assertNotFound()->assertExactJson($expected);

        $this->assertSame(1, $this->tournament->teamEntries()->where('team_id', $deleted->id)->value('group_number'));
    }

    // The schedule

    public function test_each_team_plays_the_others_of_its_group_and_nobody_else(): void
    {
        $this->withGroups([4, 3]);

        $fixtures = collect($this->generate()->assertOk()->json('data'));

        // Six matches among four teams, and three among three.
        $this->assertSame([1 => 6, 2 => 3], $fixtures->countBy('group_number')->sortKeys()->all());

        foreach ($fixtures as $fixture) {
            $letter = chr(64 + $fixture['group_number']);
            $this->assertStringStartsWith("Equipo {$letter}", $fixture['home_team']['team_name']);
            $this->assertStringStartsWith("Equipo {$letter}", $fixture['away_team']['team_name']);
            $this->assertSame(Stage::Regular->value, $fixture['stage']);
        }

        // Every pair of a group meets once.
        $pairs = $fixtures->map(fn (array $fixture): string => collect([$fixture['home_team']['team_name'], $fixture['away_team']['team_name']])->sort()->implode(' - '));
        $this->assertCount(9, $pairs->unique());
    }

    public function test_every_group_plays_its_rounds_on_the_same_days(): void
    {
        $this->withGroups([4, 3]);

        $fixtures = collect($this->generate()->assertOk()->json('data'));

        // Three rounds each: four teams play two matches a round, three play one.
        foreach ([1 => 2, 2 => 1] as $group => $matches) {
            $this->assertSame(
                ['1 2027-01-16' => $matches, '2 2027-01-23' => $matches, '3 2027-01-30' => $matches],
                $fixtures->where('group_number', $group)->countBy(fn (array $fixture): string => $fixture['round'].' '.$fixture['match_date'])->all(),
            );
        }

        // Listed round by round, as any schedule.
        $this->assertSame($fixtures->pluck('round')->sort()->values()->all(), $fixtures->pluck('round')->all());
    }

    public function test_two_legs_are_played_in_each_group(): void
    {
        $this->tournament->update(['format' => TournamentFormat::DoubleRoundRobin]);
        $this->withGroups([2, 3]);

        $fixtures = collect($this->generate()->assertOk()->json('data'));

        $this->assertSame([1 => 2, 2 => 6], $fixtures->countBy('group_number')->sortKeys()->all());
    }

    public function test_the_teams_without_a_group_are_drawn_into_one_when_the_schedule_is_made(): void
    {
        $this->withGroups([3, 1], unplaced: 3);

        $this->generate()->assertOk();

        $groups = $this->teamsByGroup();
        $this->assertSame([1, 2], array_keys($groups));
        // The ones that had a group keep it, and the rest even them out:
        // two to the group with one team, and the last to the first.
        $this->assertSame(['Equipo A1', 'Equipo A2', 'Equipo A3'], array_values(array_filter($groups[1], fn (string $name): bool => str_starts_with($name, 'Equipo A'))));
        $this->assertContains('Equipo B1', $groups[2]);
        $this->assertSame([4, 3], [count($groups[1]), count($groups[2])]);
        $this->assertSame(6 + 3, $this->tournament->fixtures()->count());
    }

    public function test_a_tournament_needs_two_teams_for_each_group(): void
    {
        $this->withGroups([0, 0, 0], unplaced: 5);

        $this->generate()
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El torneo necesita al menos 6 equipos para jugarse en 3 grupos: dos por grupo.']);

        $this->assertSame(0, $this->tournament->fixtures()->count());
        // Nobody was drawn for a schedule that wasn't made.
        $this->assertSame([0], array_keys($this->teamsByGroup()));
    }

    public function test_deleted_teams_do_not_count_for_a_group(): void
    {
        $this->withGroups([2, 2]);
        $this->team('Equipo B2')->delete();

        $this->generate()
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'El torneo necesita al menos 4 equipos para jugarse en 2 grupos: dos por grupo.']);
    }

    public function test_a_group_left_with_one_team_stops_the_schedule(): void
    {
        $this->withGroups([4, 1, 2]);

        $this->generate()
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Cada grupo necesita al menos dos equipos. Mueve un equipo al Grupo B.']);

        $this->assertSame(0, $this->tournament->fixtures()->count());

        $this->putJson($this->url('/teams/'.$this->team('Equipo A4')->id.'/group'), ['group_number' => 2])->assertOk();

        $this->generate()->assertOk()->assertJsonCount(3 + 1 + 1, 'data');
    }

    public function test_a_stopped_schedule_draws_nobody(): void
    {
        // Group A is full enough and B empty: the two without a group
        // go to B, but C stays with one.
        $this->withGroups([2, 0, 1], unplaced: 3);
        $this->tournament->teamEntries()->where('team_id', $this->team('Equipo sin grupo 3')->id)->update(['group_number' => 1]);

        $this->generate()->assertConflict();

        $this->assertSame(['Equipo sin grupo 1', 'Equipo sin grupo 2'], $this->teamsByGroup()[0]);
    }

    public function test_making_the_schedule_again_keeps_the_groups(): void
    {
        $this->withGroups([2, 2], unplaced: 2);
        $this->generate()->assertOk();
        $groups = $this->teamsByGroup();

        $this->deleteJson($this->url('/fixtures'))->assertOk();
        $this->assertSame($groups, $this->teamsByGroup());

        $this->generate()->assertOk();
        $this->assertSame($groups, $this->teamsByGroup());
    }

    public function test_a_tournament_of_one_group_has_matches_of_no_group(): void
    {
        // Numbers left from when it had groups mean nothing.
        $this->enter('Equipo 1', 2);
        $this->enter('Equipo 2', 1);
        $this->enter('Equipo 3', null);

        $fixtures = collect($this->generate()->assertOk()->assertJsonCount(3, 'data')->json('data'));

        $this->assertSame([null], $fixtures->pluck('group_number')->unique()->all());
        $this->assertSame([null], collect($this->getJson($this->url('/teams'))->json('data'))->pluck('group_number')->unique()->all());
    }

    // The standings

    public function test_each_group_has_its_table(): void
    {
        $this->withGroups([3, 2]);
        $this->generate()->assertOk();
        $this->playAll();

        $rows = collect($this->getJson($this->url('/standings'))->assertOk()->json('data'))
            ->map(fn (array $row): array => [$row['group_number'], $row['position'], $row['team']['team_name'], $row['played']])
            ->all();

        // The home team always wins, by more the later it was created:
        // nobody is level.
        $this->assertSame([1, 1, 1, 2, 2], array_column($rows, 0));
        $this->assertSame([1, 2, 3, 1, 2], array_column($rows, 1));
        $this->assertEqualsCanonicalizing(['Equipo A1', 'Equipo A2', 'Equipo A3'], array_slice(array_column($rows, 2), 0, 3));
        $this->assertEqualsCanonicalizing(['Equipo B1', 'Equipo B2'], array_slice(array_column($rows, 2), 3));
        $this->assertSame([2, 2, 2, 1, 1], array_column($rows, 3));
    }

    public function test_a_table_only_counts_the_matches_of_its_group(): void
    {
        $this->withGroups([2, 2]);
        [$a1, $a2, $b1, $b2] = $this->teams;
        $match = fn (Team $home, Team $away, int $group, int $homeScore, int $awayScore) => $this->tournament->fixtures()->create([
            'round' => 1, 'group_number' => $group, 'home_team_id' => $home->id, 'away_team_id' => $away->id,
            'match_date' => '2027-01-16', 'home_score' => $homeScore, 'away_score' => $awayScore,
        ]);
        $match($a1, $a2, 1, 0, 1);
        $match($b1, $b2, 2, 5, 0);

        $this->getJson($this->url('/standings'))->assertOk()->assertJson(['data' => [
            ['group_number' => 1, 'position' => 1, 'team' => ['team_name' => 'Equipo A2'], 'points' => 3, 'score_difference' => 1],
            ['group_number' => 1, 'position' => 2, 'team' => ['team_name' => 'Equipo A1'], 'points' => 0, 'score_difference' => -1],
            ['group_number' => 2, 'position' => 1, 'team' => ['team_name' => 'Equipo B1'], 'points' => 3, 'score_difference' => 5],
            ['group_number' => 2, 'position' => 2, 'team' => ['team_name' => 'Equipo B2'], 'points' => 0, 'score_difference' => -5],
        ]]);
    }

    // The playoffs

    /**
     * Two groups of three, where the first team of each wins everything,
     * the second beats the third, and group A's score more.
     */
    private function playTwoGroups(): void
    {
        $this->withGroups([3, 3]);

        foreach ([1 => 'A', 2 => 'B'] as $group => $letter) {
            $goals = 1 === $group ? 3 : 1;

            foreach ([[1, 2], [1, 3], [2, 3]] as [$winner, $loser]) {
                $this->tournament->fixtures()->create([
                    'round' => 1,
                    'group_number' => $group,
                    'home_team_id' => $this->team("Equipo {$letter}{$winner}")->id,
                    'away_team_id' => $this->team("Equipo {$letter}{$loser}")->id,
                    'match_date' => '2027-01-16',
                    'home_score' => $goals,
                    'away_score' => 0,
                ]);
            }
        }
    }

    /**
     * @return list<string>
     */
    private function pairs(Stage $stage): array
    {
        return $this->tournament->fixtures()
            ->with(['homeTeam', 'awayTeam'])
            ->where('stage', $stage)
            ->orderBy('bracket_position')
            ->get()
            ->map(fn (Fixture $fixture): string => "{$fixture->homeTeam->team_name} - {$fixture->awayTeam->team_name}")
            ->all();
    }

    public function test_the_first_of_each_group_go_on_and_start_against_another_groups(): void
    {
        $this->playTwoGroups();

        $this->postJson($this->url('/playoffs'), ['teams' => 4])->assertOk();

        // Group A's scored more, so its first is the best of all; each
        // plays the second of the other group.
        $this->assertSame(['Equipo A1 - Equipo B2', 'Equipo B1 - Equipo A2'], $this->pairs(Stage::Semifinals));
        // The playoffs are of no group.
        $this->assertSame([null], $this->tournament->fixtures()->playoffs()->pluck('group_number')->unique()->all());
    }

    public function test_a_final_is_between_the_firsts_of_two_groups(): void
    {
        $this->playTwoGroups();

        $this->postJson($this->url('/playoffs'), ['teams' => 2])->assertOk();

        $this->assertSame(['Equipo A1 - Equipo B1'], $this->pairs(Stage::Final));
    }

    public function test_a_deleted_team_leaves_its_place_to_the_next_of_its_group(): void
    {
        $this->playTwoGroups();
        $this->team('Equipo B1')->delete();

        $this->postJson($this->url('/playoffs'), ['teams' => 4])->assertOk();

        // B2 is now its group's first, and B3 its second.
        $this->assertSame(['Equipo A1 - Equipo B3', 'Equipo B2 - Equipo A2'], $this->pairs(Stage::Semifinals));
    }

    public function test_the_playoffs_wait_for_every_group_to_finish(): void
    {
        $this->playTwoGroups();
        $this->tournament->fixtures()->where('group_number', 2)->first()->update(['home_score' => null, 'away_score' => null]);

        $this->postJson($this->url('/playoffs'), ['teams' => 2])
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Todos los partidos de las jornadas deben tener resultado antes de crear la liguilla.']);
    }

    // Elsewhere

    public function test_the_public_link_says_the_groups(): void
    {
        $this->withGroups([2, 2]);
        $this->generate()->assertOk();
        $token = $this->putJson($this->url('/public-link'))->assertOk()->json('data.public_token');
        $this->app['auth']->forgetGuards();

        $data = $this->getJson("/api/v1/public/tournaments/{$token}")->assertOk()->json('data');

        $this->assertSame(2, $data['tournament']['group_count']);
        $this->assertEqualsCanonicalizing([1, 2], array_column($data['fixtures'], 'group_number'));
        $this->assertSame([1, 1, 2, 2], array_column($data['standings'], 'group_number'));
    }

    public function test_a_teams_calendar_names_its_group(): void
    {
        $this->withGroups([2, 2]);
        $this->generate()->assertOk();
        $team = $this->team('Equipo B1');
        $team->forceFill(['calendar_token' => Team::newCalendarToken()])->save();
        $this->app['auth']->forgetGuards();

        $calendar = str_replace("\r\n ", '', (string) $this->get("/api/v1/public/teams/{$team->calendar_token}/calendar.ics")->assertOk()->getContent());

        $this->assertStringContainsString('DESCRIPTION:Jornada 1 · Grupo B · Apertura 2027', $calendar);
    }

    public function test_a_teams_matches_say_their_group(): void
    {
        $this->withGroups([2, 2]);
        $this->generate()->assertOk();

        $this->getJson('/api/v1/teams/'.$this->team('Equipo B1')->id.'/fixtures')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.group_number', 2);
    }
}
