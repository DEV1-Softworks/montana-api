<?php

namespace App\Models;

use App\Enums\LeagueTimezone;
use App\Enums\Stage;
use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * A match in a tournament's schedule. Its teams and round are set when the
 * schedule is made; its day, time and field can change. Its scores are null
 * until it has a result.
 *
 * A match that is moved says so (see noteMove): `moved_at` is when, and
 * `moved_from` the day, time and field it had until then.
 *
 * A match that won't be played on its day, and has no new one yet, is
 * postponed (see postpone): `postponed_at` is when that was said. It keeps
 * the day, time and field it had, which nobody should go by until it is
 * given them again.
 */
class Fixture extends Model
{
    protected $fillable = [
        'tournament_id',
        'round',
        'group_number',
        'stage',
        'bracket_position',
        'leg',
        'home_team_id',
        'away_team_id',
        'match_date',
        'match_time',
        'field_name',
        'home_score',
        'away_score',
        'home_penalties',
        'away_penalties',
        'no_show_team_id',
    ];

    // Its teams are sent by name instead (see homeTeam). A schedule can be
    // hundreds of matches long, and phones load it on a weak signal.
    protected $hidden = [
        'home_team_id',
        'away_team_id',
        'created_at',
        'updated_at',
        // Sent together, as moved_from.
        'moved_from_date',
        'moved_from_time',
        'moved_from_field',
    ];

    protected $appends = ['moved_from'];

    protected function casts(): array
    {
        return [
            'tournament_id' => 'integer',
            'round' => 'integer',
            'group_number' => 'integer',
            'stage' => Stage::class,
            'bracket_position' => 'integer',
            'leg' => 'integer',
            'home_team_id' => 'integer',
            'away_team_id' => 'integer',
            'match_date' => 'date:Y-m-d',
            'moved_at' => 'datetime',
            'postponed_at' => 'datetime',
            'moved_from_date' => 'date:Y-m-d',
            'home_score' => 'integer',
            'away_score' => 'integer',
            'home_penalties' => 'integer',
            'away_penalties' => 'integer',
            'no_show_team_id' => 'integer',
        ];
    }

    /**
     * "18:30": some databases add the seconds.
     *
     * @return Attribute<string|null, string|null>
     */
    protected function matchTime(): Attribute
    {
        return Attribute::get(fn (?string $value): ?string => null === $value ? null : substr($value, 0, 5));
    }

    /**
     * Where the match was until it was last moved, as its day, time and
     * field are sent, or null when it never was.
     *
     * @return Attribute<array{match_date: string, match_time: string|null, field_name: string|null}|null, never>
     */
    protected function movedFrom(): Attribute
    {
        return Attribute::get(fn (): ?array => null === $this->moved_at ? null : self::place(
            $this->moved_from_date?->toDateString(),
            $this->moved_from_time,
            $this->moved_from_field,
        ));
    }

    public function isPostponed(): bool
    {
        return null !== $this->postponed_at;
    }

    /**
     * Leaves the match waiting for a new day. One that already is stays as
     * it was: saying it again is no news to its teams.
     */
    public function postpone(): void
    {
        $this->postponed_at ??= now();
    }

    /**
     * Notes whether the change about to be saved moves the match, for its
     * teams to be told. Call it before saving a new day, time or field.
     *
     * Saving them is also what puts a postponed match back in the schedule:
     * it is no longer postponed, whether its day is new or the one it had.
     *
     * A match moves when it changes something it already had: its day, or a
     * time or field that were set. Giving it a time or a field for the first
     * time completes the schedule, and moves nothing. Nor does a change to a
     * match that was played, which only corrects the record.
     *
     * Putting it back where it was before its last move takes the notice
     * away: then it didn't move after all.
     */
    public function noteMove(): void
    {
        $this->postponed_at = null;

        $before = self::place(
            $this->getOriginal('match_date')?->toDateString(),
            $this->getOriginal('match_time'),
            $this->getOriginal('field_name'),
        );
        $after = self::place($this->match_date?->toDateString(), $this->match_time, $this->field_name);

        $moves = $before['match_date'] !== $after['match_date']
            || (null !== $before['match_time'] && $before['match_time'] !== $after['match_time'])
            || (null !== $before['field_name'] && $before['field_name'] !== $after['field_name']);

        if (! $moves || null !== $this->home_score) {
            return;
        }

        $isBack = $after === $this->moved_from;

        $this->moved_at = $isBack ? null : now();
        $this->moved_from_date = $isBack ? null : $before['match_date'];
        $this->moved_from_time = $isBack ? null : $before['match_time'];
        $this->moved_from_field = $isBack ? null : $before['field_name'];
    }

    /**
     * A day, time and field, the way they are sent and compared.
     *
     * @return array{match_date: string|null, match_time: string|null, field_name: string|null}
     */
    private static function place(?string $date, ?string $time, ?string $field): array
    {
        // "18:30": some databases add the seconds.
        return ['match_date' => $date, 'match_time' => null === $time ? null : substr($time, 0, 5), 'field_name' => $field];
    }

    /**
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function withResult(Builder $query): void
    {
        $query->whereNotNull('home_score');
    }

    /**
     * The regular rounds, which make the standings.
     *
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function regular(Builder $query): void
    {
        $query->where('stage', Stage::Regular);
    }

    /**
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function playoffs(Builder $query): void
    {
        $query->where('stage', '!=', Stage::Regular);
    }

    /**
     * In the order they are played. The ones without a time come last in
     * their day.
     *
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function asPlayed(Builder $query): void
    {
        $query->orderBy('match_date')
            ->orderByRaw('match_time is null')
            ->orderBy('match_time')
            ->orderBy('id');
    }

    /**
     * With its teams' names and its tournament, as a match comes when it is
     * listed outside its tournament: what names the tournament, its sport,
     * and the time zone of its league, which says which day it is at the
     * field. Only for matches whose league still exists.
     *
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function withTournament(Builder $query): void
    {
        $query->with([
            'homeTeam:id,team_name',
            'awayTeam:id,team_name',
            'tournament' => fn (BelongsTo $tournament) => $tournament
                ->select(['id', 'league_id', 'tournament_name', 'sport'])
                ->addSelect(['timezone' => League::query()->select('timezone')->whereColumn('leagues.id', 'tournaments.league_id')]),
        ]);
    }

    /**
     * The ones whose day hasn't passed: today's and later, by the clock at
     * the field, which is its league's. At one moment it can be the 17th
     * in Cancún and still the 16th in Tijuana.
     *
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function dayNotPassed(Builder $query): void
    {
        $query->where(function (Builder $days): void {
            foreach (LeagueTimezone::days() as $today => $timezones) {
                $days->orWhere(fn (Builder $there) => $there
                    ->whereDate('match_date', '>=', $today)
                    ->whereHas('tournament.league', fn (Builder $leagues) => $leagues->whereIn('timezone', $timezones)));
            }
        });
    }

    public function isPlayoff(): bool
    {
        return Stage::Regular !== $this->stage;
    }

    /**
     * The team that won it, on penalties if it came to that. Null without a
     * result, or after a draw. A two-legged tie is won over both matches
     * (see Playoffs::advance).
     */
    public function winnerId(): ?int
    {
        if (null === $this->home_score || null === $this->away_score) {
            return null;
        }

        return match ([$this->home_score, $this->home_penalties] <=> [$this->away_score, $this->away_penalties]) {
            1 => $this->home_team_id,
            -1 => $this->away_team_id,
            default => null,
        };
    }

    /**
     * Whether it was played: it has a result, and both teams showed up.
     */
    public function wasPlayed(): bool
    {
        return null !== $this->home_score && null === $this->no_show_team_id;
    }

    /**
     * What its players did, for the ones someone noted it of.
     *
     * @return HasMany<FixturePlayer, $this>
     */
    public function players(): HasMany
    {
        return $this->hasMany(FixturePlayer::class);
    }

    /**
     * @return BelongsTo<Tournament, $this>
     */
    public function tournament(): BelongsTo
    {
        return $this->belongsTo(Tournament::class);
    }

    /**
     * A team keeps its place in the schedule after its captain deletes it,
     * so its rivals can still see who they were going to play.
     *
     * @return BelongsTo<Team, $this>
     */
    public function homeTeam(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'home_team_id')->withTrashed();
    }

    /**
     * @return BelongsTo<Team, $this>
     */
    public function awayTeam(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'away_team_id')->withTrashed();
    }
}
