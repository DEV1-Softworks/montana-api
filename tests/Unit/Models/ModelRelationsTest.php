<?php

namespace Tests\Unit\Models;

use App\Models\Fixture;
use App\Models\League;
use App\Models\Profile;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tournament;
use App\Models\TournamentTeam;
use App\Models\User;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\Relations\Relation;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ModelRelationsTest extends TestCase
{
    /**
     * @return array<string, array{0: class-string, 1: string, 2: class-string<Relation>, 3: class-string, 4: string}>
     */
    public static function relationProvider(): array
    {
        return [
            'user has one profile' => [User::class, 'profile', HasOne::class, Profile::class, 'user_id'],
            'user has many captained teams' => [User::class, 'captainedTeams', HasMany::class, Team::class, 'captain_user_id'],
            'profile belongs to user' => [Profile::class, 'user', BelongsTo::class, User::class, 'user_id'],
            'team belongs to captain' => [Team::class, 'captain', BelongsTo::class, User::class, 'captain_user_id'],
            'team has many members' => [Team::class, 'members', HasMany::class, TeamMember::class, 'team_id'],
            'team member belongs to team' => [TeamMember::class, 'team', BelongsTo::class, Team::class, 'team_id'],
            'team member belongs to user' => [TeamMember::class, 'user', BelongsTo::class, User::class, 'user_id'],
            'league belongs to responsible user' => [League::class, 'responsible', BelongsTo::class, User::class, 'responsible_user_id'],
            'league has many tournaments' => [League::class, 'tournaments', HasMany::class, Tournament::class, 'league_id'],
            'tournament belongs to league' => [Tournament::class, 'league', BelongsTo::class, League::class, 'league_id'],
            'tournament has many team entries' => [Tournament::class, 'teamEntries', HasMany::class, TournamentTeam::class, 'tournament_id'],
            'tournament team belongs to tournament' => [TournamentTeam::class, 'tournament', BelongsTo::class, Tournament::class, 'tournament_id'],
            'tournament team belongs to team' => [TournamentTeam::class, 'team', BelongsTo::class, Team::class, 'team_id'],
            'tournament has many fixtures' => [Tournament::class, 'fixtures', HasMany::class, Fixture::class, 'tournament_id'],
            'fixture belongs to tournament' => [Fixture::class, 'tournament', BelongsTo::class, Tournament::class, 'tournament_id'],
            'fixture belongs to home team' => [Fixture::class, 'homeTeam', BelongsTo::class, Team::class, 'home_team_id'],
            'fixture belongs to away team' => [Fixture::class, 'awayTeam', BelongsTo::class, Team::class, 'away_team_id'],
        ];
    }

    #[DataProvider('relationProvider')]
    public function test_relationships_are_defined(
        string $model,
        string $relation,
        string $relationType,
        string $related,
        string $foreignKey,
    ): void {
        $instance = (new $model)->{$relation}();

        $this->assertInstanceOf($relationType, $instance);
        $this->assertInstanceOf($related, $instance->getRelated());

        $this->assertSame($foreignKey, $instance->getForeignKeyName());
    }
}
