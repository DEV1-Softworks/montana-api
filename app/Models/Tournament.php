<?php

namespace App\Models;

use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Support\Standings;
use Closure;
use Database\Factories\TournamentFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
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

    // Without its public link or whether that names the suspended players
    // (public_suspensions): each changes at an address of its own (see
    // PublicLinkController), never with the tournament's fields.
    protected $fillable = [
        'league_id',
        'tournament_name',
        'sport',
        'description',
        'rules_url',
        'start_date',
        'format',
        'yellow_card_limit',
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
     *
     * @return list<array<string, mixed>>
     */
    public function standings(): array
    {
        $fixtures = $this->fixtures()->regular()->get();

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
