<?php

namespace Tests\Feature\Api\V1;

use App\Enums\Branch;
use App\Enums\Sport;
use App\Models\League;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * The branch of a team and of a tournament: who plays in them. Soccer and
 * American football have two, and flag football a mixed one too. A team
 * only gets into a tournament of its branch.
 */
class BranchesTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private League $league;

    protected function setUp(): void
    {
        parent::setUp();

        // Captain of the teams and responsible for the league.
        $this->user = User::factory()->create();
        $this->league = League::factory()->for($this->user, 'responsible')->create();

        Sanctum::actingAs($this->user);
    }

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function teamPayload(array $overrides = []): array
    {
        return ['team_name' => 'Team Rex', 'sport' => 1, 'foundation_date' => '2023-08-19', ...$overrides];
    }

    /**
     * @param  array<string, mixed>  $overrides
     * @return array<string, mixed>
     */
    private function tournamentPayload(array $overrides = []): array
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
     * @param  array<string, mixed>  $fields
     */
    private function team(array $fields = []): Team
    {
        return Team::factory()->create(['captain_user_id' => $this->user->id, ...$fields]);
    }

    /**
     * @param  array<string, mixed>  $fields
     */
    private function tournament(array $fields = []): Tournament
    {
        return Tournament::factory()->for($this->league)->create($fields);
    }

    private function tournamentsUrl(): string
    {
        return "/api/v1/leagues/{$this->league->id}/tournaments";
    }

    // Teams

    public function test_a_team_has_the_branch_it_was_created_with(): void
    {
        $id = $this->postJson('/api/v1/teams', $this->teamPayload(['branch' => 2]))
            ->assertOk()
            ->assertJsonPath('data.branch', 2)
            ->json('data.id');

        $this->getJson("/api/v1/teams/{$id}")->assertOk()->assertJsonPath('data.branch', 2);
        $this->getJson('/api/v1/teams')->assertOk()->assertJsonPath('data.0.branch', 2);
    }

    public function test_a_team_created_without_a_branch_has_none(): void
    {
        $this->postJson('/api/v1/teams', $this->teamPayload())->assertOk()->assertJsonPath('data.branch', null);
    }

    public function test_a_team_keeps_its_branch_when_a_change_does_not_say(): void
    {
        $team = $this->team(['branch' => Branch::Female]);

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['team_name' => 'Halconas']))->assertOk();

        $this->assertSame(Branch::Female, $team->refresh()->branch);
        $this->assertSame('Halconas', $team->team_name);
    }

    public function test_a_captain_changes_the_teams_branch(): void
    {
        $team = $this->team();

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['branch' => 1]))->assertOk();
        $this->assertSame(Branch::Male, $team->refresh()->branch);

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['branch' => 2]))->assertOk();
        $this->assertSame(Branch::Female, $team->refresh()->branch);
    }

    #[DataProvider('badBranchProvider')]
    public function test_a_branch_has_to_be_one_that_exists(mixed $branch, string $message): void
    {
        $team = $this->team(['branch' => Branch::Male]);
        $tournament = $this->tournament(['branch' => Branch::Male]);
        $expected = ['success' => false, 'error' => ['branch' => [$message]]];

        $this->postJson('/api/v1/teams', $this->teamPayload(['branch' => $branch]))->assertBadRequest()->assertExactJson($expected);
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['branch' => $branch]))->assertBadRequest()->assertExactJson($expected);
        $this->postJson($this->tournamentsUrl(), $this->tournamentPayload(['branch' => $branch]))->assertBadRequest()->assertExactJson($expected);
        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['branch' => $branch]))->assertBadRequest()->assertExactJson($expected);

        $this->assertSame(Branch::Male, $team->refresh()->branch);
        $this->assertSame(Branch::Male, $tournament->refresh()->branch);
        $this->assertSame(1, Team::count());
        $this->assertSame(1, Tournament::count());
    }

    /**
     * @return array<string, array{0: mixed, 1: string}>
     */
    public static function badBranchProvider(): array
    {
        return [
            'one that does not exist' => [4, 'El valor del campo rama no es válido.'],
            'zero' => [0, 'El valor del campo rama no es válido.'],
            // Once it has one it keeps one.
            'none' => [null, 'El campo rama debe ser un número entero.'],
            'a name' => ['femenil', 'El campo rama debe ser un número entero.'],
        ];
    }

    #[DataProvider('mixedProvider')]
    public function test_only_flag_football_has_a_mixed_branch(int $sport, ?string $message): void
    {
        $team = $this->team(['sport' => $sport]);
        $tournament = $this->tournament(['sport' => $sport]);
        $requests = [
            fn () => $this->postJson('/api/v1/teams', $this->teamPayload(['sport' => $sport, 'branch' => 3])),
            fn () => $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => $sport, 'branch' => 3])),
            fn () => $this->postJson($this->tournamentsUrl(), $this->tournamentPayload(['sport' => $sport, 'branch' => 3])),
            fn () => $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['sport' => $sport, 'branch' => 3])),
        ];

        foreach ($requests as $request) {
            null === $message
                ? $request()->assertOk()
                : $request()->assertBadRequest()->assertExactJson(['success' => false, 'error' => ['branch' => [$message]]]);
        }

        $this->assertSame(null === $message ? Branch::Mixed : null, $team->refresh()->branch);
        $this->assertSame(null === $message ? Branch::Mixed : null, $tournament->refresh()->branch);
        $this->assertSame(null === $message ? 2 : 1, Team::count());
        $this->assertSame(null === $message ? 2 : 1, Tournament::count());
    }

    /**
     * @return array<string, array{0: int, 1: string|null}>
     */
    public static function mixedProvider(): array
    {
        return [
            'soccer' => [1, 'En fútbol soccer no hay rama mixta.'],
            'American football' => [2, 'En fútbol americano no hay rama mixta.'],
            'flag football' => [3, null],
        ];
    }

    public function test_every_sport_has_a_male_and_a_female_branch(): void
    {
        foreach (Sport::cases() as $sport) {
            foreach ([1, 2] as $branch) {
                $this->postJson('/api/v1/teams', $this->teamPayload(['sport' => $sport->value, 'branch' => $branch]))->assertOk();
                $this->postJson($this->tournamentsUrl(), $this->tournamentPayload(['sport' => $sport->value, 'branch' => $branch]))->assertOk();
            }
        }
    }

    public function test_a_mixed_team_or_tournament_can_not_move_to_a_sport_without_that_branch(): void
    {
        $team = $this->team(['sport' => Sport::FlagFootball, 'branch' => Branch::Mixed]);
        $tournament = $this->tournament(['sport' => Sport::FlagFootball, 'branch' => Branch::Mixed]);
        $expected = ['success' => false, 'error' => ['branch' => ['En fútbol soccer no hay rama mixta.']]];

        // The branch isn't sent: it is the one they have that doesn't fit.
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => 1]))->assertBadRequest()->assertExactJson($expected);
        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['sport' => 1]))->assertBadRequest()->assertExactJson($expected);

        $this->assertSame(Sport::FlagFootball, $team->refresh()->sport);
        $this->assertSame(Sport::FlagFootball, $tournament->refresh()->sport);

        // With one the new sport has, both change.
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['sport' => 1, 'branch' => 2]))->assertOk();
        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['sport' => 1, 'branch' => 2]))->assertOk();

        $this->assertSame([Sport::Soccer, Branch::Female], [$team->refresh()->sport, $team->branch]);
        $this->assertSame([Sport::Soccer, Branch::Female], [$tournament->refresh()->sport, $tournament->branch]);
    }

    // Tournaments

    public function test_a_tournament_has_the_branch_it_was_created_with(): void
    {
        $id = $this->postJson($this->tournamentsUrl(), $this->tournamentPayload(['branch' => 2]))
            ->assertOk()
            ->assertJsonPath('data.branch', 2)
            ->json('data.id');

        $this->getJson($this->tournamentsUrl())->assertOk()->assertJsonPath('data.0.id', $id)->assertJsonPath('data.0.branch', 2);
    }

    public function test_a_tournament_created_without_a_branch_has_none(): void
    {
        $this->postJson($this->tournamentsUrl(), $this->tournamentPayload())->assertOk()->assertJsonPath('data.branch', null);
    }

    public function test_a_tournament_keeps_its_branch_when_a_change_does_not_say(): void
    {
        $tournament = $this->tournament(['branch' => Branch::Female]);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['tournament_name' => 'Clausura']))->assertOk();

        $this->assertSame(Branch::Female, $tournament->refresh()->branch);
        $this->assertSame('Clausura', $tournament->tournament_name);
    }

    // A team in a tournament

    public function test_a_team_only_gets_into_a_tournament_of_its_branch(): void
    {
        $tournament = $this->tournament(['branch' => Branch::Female]);
        $men = $this->team(['branch' => Branch::Male]);
        $women = $this->team(['branch' => Branch::Female]);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $men->id])
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Ese equipo es de la rama varonil y este torneo es de la rama femenil.']);
        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $women->id])->assertOk();

        $this->assertSame([$women->id], $tournament->teamEntries()->pluck('team_id')->all());
    }

    public function test_a_team_or_a_tournament_that_does_not_say_its_branch_fits_any(): void
    {
        $open = $this->tournament();
        $female = $this->tournament(['branch' => Branch::Female]);
        $unsaid = $this->team();
        $men = $this->team(['branch' => Branch::Male]);

        $this->postJson("/api/v1/tournaments/{$open->id}/teams", ['team_id' => $men->id])->assertOk();
        $this->postJson("/api/v1/tournaments/{$open->id}/teams", ['team_id' => $unsaid->id])->assertOk();
        $this->postJson("/api/v1/tournaments/{$female->id}/teams", ['team_id' => $unsaid->id])->assertOk();

        $this->assertSame(2, $open->teamEntries()->count());
        $this->assertSame(1, $female->teamEntries()->count());
    }

    public function test_a_team_can_not_take_a_branch_other_than_its_tournaments(): void
    {
        $tournament = $this->tournament(['branch' => Branch::Female]);
        $team = $this->team();
        $tournament->teamEntries()->create(['team_id' => $team->id]);

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['branch' => 1]))
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['branch' => ['El equipo ya está en un torneo de otra rama. Mientras lo esté no puede cambiar de rama.']]]);
        $this->assertNull($team->refresh()->branch);

        // The tournament's own, it can.
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['branch' => 2]))->assertOk();
        $this->assertSame(Branch::Female, $team->refresh()->branch);
    }

    public function test_a_team_takes_any_branch_while_its_tournaments_say_none_or_are_gone(): void
    {
        $team = $this->team();
        $this->tournament()->teamEntries()->create(['team_id' => $team->id]);
        $deleted = $this->tournament(['branch' => Branch::Female]);
        $deleted->teamEntries()->create(['team_id' => $team->id]);
        $deleted->delete();

        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(['branch' => 1]))->assertOk();

        $this->assertSame(Branch::Male, $team->refresh()->branch);
    }

    public function test_a_tournament_can_not_take_a_branch_other_than_its_teams(): void
    {
        $tournament = $this->tournament();
        $tournament->teamEntries()->create(['team_id' => $this->team(['branch' => Branch::Male])->id]);
        $tournament->teamEntries()->create(['team_id' => $this->team()->id]);

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['branch' => 2]))
            ->assertBadRequest()
            ->assertExactJson(['success' => false, 'error' => ['branch' => ['El torneo ya tiene equipos de otra rama. Quítalos para poder cambiar la rama.']]]);
        $this->assertNull($tournament->refresh()->branch);

        // Theirs, it can: the team that says none fits any.
        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['branch' => 1]))->assertOk();
        $this->assertSame(Branch::Male, $tournament->refresh()->branch);
    }

    public function test_a_deleted_team_does_not_hold_a_tournaments_branch(): void
    {
        $tournament = $this->tournament();
        $team = $this->team(['branch' => Branch::Male]);
        $tournament->teamEntries()->create(['team_id' => $team->id]);
        $team->delete();

        $this->putJson("/api/v1/tournaments/{$tournament->id}", $this->tournamentPayload(['branch' => 2]))->assertOk();

        $this->assertSame(Branch::Female, $tournament->refresh()->branch);
    }

    public function test_flag_football_is_a_sport_of_its_own(): void
    {
        $tournament = $this->tournament(['sport' => Sport::FlagFootball]);
        $flag = $this->team(['sport' => Sport::FlagFootball]);
        $tackle = $this->team(['sport' => Sport::AmericanFootball]);

        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $tackle->id])
            ->assertConflict()
            ->assertExactJson(['success' => false, 'message' => 'Ese equipo juega fútbol americano y este torneo es de flag football.']);
        $this->postJson("/api/v1/tournaments/{$tournament->id}/teams", ['team_id' => $flag->id])->assertOk();

        // Without cards, so without a limit of yellow ones.
        $this->assertNull($tournament->refresh()->yellow_card_limit);
    }
}
