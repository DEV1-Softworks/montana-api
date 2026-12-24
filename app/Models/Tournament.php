<?php

namespace App\Models;

use App\Enums\Branch;
use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Support\Standings;
use Closure;
use Database\Factories\TournamentFactory;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class Tournament extends Model
{
    /** @use HasFactory<TournamentFactory> */
    use HasFactory, SoftDeletes;

    /** How long a public link's token is. Too long to guess: 36 to the 32nd. */
    public const PUBLIC_TOKEN_LENGTH = 32;

    /** The yellow cards that suspend a player, unless the tournament says otherwise. */
    public const DEFAULT_YELLOW_CARD_LIMIT = 5;

    /** The most groups its teams can be shared out in: A to H. */
    public const MAX_GROUPS = 8;

    // Without its public link or whether that names the suspended players
    // (public_suspensions): each changes at an address of its own (see
    // PublicLinkController), never with the tournament's fields.
    protected $fillable = [
        'league_id',
        'tournament_name',
        'sport',
        'branch',
        'description',
        'rules_url',
        'start_date',
        'format',
        'group_count',
        'yellow_card_limit',
    ];

    // One group, unless it says otherwise: every team plays every other.
    protected $attributes = [
        'group_count' => 1,
    ];

    // How its playoffs are played is set when they are made, never by a
    // change to the tournament, and shows in their matches.
    protected $hidden = [
        'playoff_legs',
        'playoff_final_legs',
        'playoff_third_place',
    ];

    protected function casts(): array
    {
        return [
            'start_date' => 'date:Y-m-d',
            'format' => TournamentFormat::class,
            'sport' => Sport::class,
            'branch' => Branch::class,
            'group_count' => 'integer',
            'yellow_card_limit' => 'integer',
            'public_suspensions' => 'boolean',
            'playoff_legs' => 'integer',
            'playoff_final_legs' => 'integer',
            'playoff_third_place' => 'boolean',
        ];
    }

    /**
     * How many yellow cards suspend a player (yellow_card_limit) only
     * means something in a sport with cards: in any other it is null,
     * however the tournament is saved. A new tournament of a sport with
     * cards that doesn't say starts with the usual limit; null there
     * means that yellow cards never add up to a suspension.
     */
    protected static function booted(): void
    {
        static::saving(function (self $tournament): void {
            if (! $tournament->sport?->hasCards()) {
                $tournament->yellow_card_limit = null;
            } elseif (! $tournament->exists && ! array_key_exists('yellow_card_limit', $tournament->getAttributes())) {
                $tournament->yellow_card_limit = self::DEFAULT_YELLOW_CARD_LIMIT;
            }
        });
    }

    /**
     * A tournament that exists, in a league that does too, or null.
     * Deleting a league leaves nobody to manage its tournaments, so they
     * count as gone with it.
     */
    public static function findActive(int $id): ?self
    {
        return self::whereHas('league')->with('league')->find($id);
    }

    /**
     * The tournament a public link is for, or null: when nobody shared one
     * with that token, when the link was turned off, and when the
     * tournament or its league is gone.
     */
    public static function findShared(string $token): ?self
    {
        return self::whereHas('league')->with('league')->where('public_token', $token)->first();
    }

    /**
     * A token for a public link. Lower case, so it reads the same to
     * databases that tell capitals apart and to the ones that don't.
     */
    public static function newPublicToken(): string
    {
        return Str::lower(Str::random(self::PUBLIC_TOKEN_LENGTH));
    }

    /**
     * @return BelongsTo<League, $this>
     */
    public function league(): BelongsTo
    {
        return $this->belongsTo(League::class);
    }

    /**
     * The places teams have in this tournament.
     *
     * @return HasMany<TournamentTeam, $this>
     */
    public function teamEntries(): HasMany
    {
        return $this->hasMany(TournamentTeam::class);
    }

    /**
     * Whether any team that still exists has a place in it. Then its sport
     * has to stay: it is theirs.
     */
    public function hasTeams(): bool
    {
        return Team::whereIn('id', $this->teamEntries()->select('team_id'))->exists();
    }

    /**
     * Whether a team of another branch has a place in it. Then it can't be
     * of the one it has now. A team that doesn't say its branch fits any.
     */
    public function hasTeamsOfAnotherBranch(): bool
    {
        return Team::whereIn('id', $this->teamEntries()->select('team_id'))
            ->whereNotNull('branch')
            ->where('branch', '!=', $this->branch)
            ->exists();
    }

    /**
     * Whether its teams are shared out in groups, each playing among
     * themselves, instead of all playing all.
     */
    public function hasGroups(): bool
    {
        return $this->group_count > 1;
    }

    /** What a group is called, by its number: "Grupo A" for the first. */
    public static function groupName(int $number): string
    {
        return 'Grupo '.chr(ord('A') + $number - 1);
    }

    /**
     * Its teams that still exist, by name, each with the group it is in
     * (group_number): null until it is drawn or put in one, and always in
     * a tournament of one group.
     *
     * @return Collection<int, Team>
     */
    public function teamsWithGroups(): Collection
    {
        $groups = $this->teamEntries()->pluck('group_number', 'team_id');

        return Team::whereIn('id', $groups->keys())
            ->orderBy('team_name')
            ->orderBy('id')
            ->get()
            ->each(fn (Team $team) => $team->setAttribute('group_number', $this->groupOf($groups[$team->id])));
    }

    /**
     * The group a number kept for a team stands for, or null when it is
     * none of the ones the tournament has now.
     */
    public function groupOf(?int $number): ?int
    {
        return $this->hasGroups() && null !== $number && $number <= $this->group_count ? $number : null;
    }

    /**
     * The matches in its schedule.
     *
     * @return HasMany<Fixture, $this>
     */
    public function fixtures(): HasMany
    {
        return $this->hasMany(Fixture::class);
    }

    /**
     * Its matches with their teams' names, round by round, each in the
     * order it is played. The ones without a time come last in their day.
     * Each says whether anything was noted of its players (has_stats).
     *
     * @return HasMany<Fixture, $this>
     */
    public function schedule(): HasMany
    {
        return $this->fixtures()
            ->with(['homeTeam:id,team_name', 'awayTeam:id,team_name'])
            ->withExists('players as has_stats')
            ->orderBy('round')
            ->asPlayed();
    }

    /**
     * Its table, as the API sends it: every team in the regular rounds,
     * first to last, by its sport's points. The playoffs don't count for it.
     * With groups it is one table after another, each with positions of
     * its own, and every row says which group it is of (group_number,
     * null in a tournament of one group).
     *
     * @return list<array<string, mixed>>
     */
    public function standings(): array
    {
        return $this->fixtures()->regular()->get()
            ->groupBy(fn (Fixture $fixture): int => $fixture->group_number ?? 0)
            ->sortKeys()
            ->flatMap(fn (EloquentCollection $fixtures, int $group): array => array_map(
                fn (array $row): array => [...$row, 'group_number' => 0 === $group ? null : $group],
                $this->table($fixtures),
            ))
            ->values()
            ->all();
    }

    /**
     * The table of the teams that play these matches.
     *
     * @param  EloquentCollection<int, Fixture>  $fixtures
     * @return list<array<string, mixed>>
     */
    private function table(EloquentCollection $fixtures): array
    {
        // With the ones deleted since, which keep their matches. By name, as
        // teams that share a position are listed.
        $teams = Team::withTrashed()
            ->whereIn('id', $fixtures->pluck('home_team_id')->merge($fixtures->pluck('away_team_id'))->unique())
            ->get(['id', 'team_name'])
            ->sortBy(fn (Team $team): string => Str::lower(Str::ascii($team->team_name)))
            ->keyBy('id');

        $results = $fixtures->whereNotNull('home_score')->map(fn (Fixture $fixture): array => [
            'home' => $fixture->home_team_id,
            'away' => $fixture->away_team_id,
            'home_score' => $fixture->home_score,
            'away_score' => $fixture->away_score,
        ]);

        return array_map(function (array $row) use ($teams): array {
            ['position' => $position, 'team_id' => $teamId] = $row;
            unset($row['position'], $row['team_id']);

            return ['position' => $position, 'team' => $teams[$teamId]->only(['id', 'team_name']), ...$row];
        }, Standings::table($teams->modelKeys(), $results->values()->all(), $this->sport));
    }

    /**
     * Makes a change that depends on whether the tournament has fixtures,
     * or that creates them. One runs at a time, so a team can't slip in
     * while the schedule is being made from another phone. The change gets
     * the tournament as it is by then.
     *
     * @template T
     *
     * @param  Closure(self): T  $change
     * @return T
     */
    public function whileLocked(Closure $change): mixed
    {
        return DB::transaction(fn () => $change(self::query()->lockForUpdate()->findOrFail($this->id)));
    }
}
