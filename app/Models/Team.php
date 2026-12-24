<?php

namespace App\Models;

use App\Enums\Branch;
use App\Enums\Sport;
use Database\Factories\TeamFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class Team extends Model
{
    /** @use HasFactory<TeamFactory> */
    use HasFactory, SoftDeletes;

    /** How long a calendar's token is. Too long to guess: 36 to the 32nd. */
    public const CALENDAR_TOKEN_LENGTH = 32;

    // Without its calendar's token: that changes at an address of its own
    // (see TeamCalendarController), never with the team's fields.
    protected $fillable = [
        'captain_user_id',
        'team_name',
        'sport',
        'branch',
        'team_logo',
        'foundation_date',
        'brochure',
    ];

    // Whoever has the token reads the team's matches without signing in,
    // so it is only sent to the team's own people (see TeamsController).
    protected $hidden = [
        'calendar_token',
    ];

    protected function casts(): array
    {
        return [
            'captain_user_id' => 'integer',
            'sport' => Sport::class,
            'branch' => Branch::class,
        ];
    }

    /**
     * The team a calendar's address is for, or null: when no team has that
     * token, when its calendar was turned off, and when the team is gone.
     */
    public static function findByCalendarToken(string $token): ?self
    {
        return self::where('calendar_token', $token)->first();
    }

    /**
     * A token for a calendar's address. Lower case, so it reads the same to
     * databases that tell capitals apart and to the ones that don't.
     */
    public static function newCalendarToken(): string
    {
        return Str::lower(Str::random(self::CALENDAR_TOKEN_LENGTH));
    }

    /**
     * Whether the user is one of the team's own people: its captain, or
     * someone who plays on it.
     */
    public function isCaptainedOrPlayedBy(User $user): bool
    {
        return $this->isCaptainedBy($user) || $this->hasMember($user);
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function captain(): BelongsTo
    {
        return $this->belongsTo(User::class, 'captain_user_id');
    }

    /**
     * @return HasMany<TeamMember, $this>
     */
    public function members(): HasMany
    {
        return $this->hasMany(TeamMember::class);
    }

    /**
     * The invitations to play on it that are waiting for an answer.
     *
     * @return HasMany<TeamInvitation, $this>
     */
    public function invitations(): HasMany
    {
        return $this->hasMany(TeamInvitation::class);
    }

    /**
     * Whether it has a place in a tournament that still exists. Then its
     * sport has to stay: it is the tournament's.
     */
    public function isInATournament(): bool
    {
        return TournamentTeam::where('team_id', $this->id)->whereHas('tournament.league')->exists();
    }

    /**
     * Whether it has a place in a tournament that still exists and is of a
     * branch other than the team's. Then the team can't be of this one. A
     * tournament that doesn't say its branch takes teams of any.
     */
    public function isInATournamentOfAnotherBranch(): bool
    {
        return TournamentTeam::where('team_id', $this->id)
            ->whereHas('tournament', fn (Builder $tournaments) => $tournaments
                ->whereHas('league')
                ->whereNotNull('branch')
                ->where('branch', '!=', $this->branch))
            ->exists();
    }

    /**
     * Its matches in every tournament that still exists, in the order they
     * are played, each with its teams' names and its tournament. A deleted
     * tournament or league takes its matches with it.
     *
     * @return Builder<Fixture>
     */
    public function schedule(): Builder
    {
        return Fixture::query()
            ->where(fn (Builder $query) => $query->where('home_team_id', $this->id)->orWhere('away_team_id', $this->id))
            ->whereHas('tournament.league')
            ->with(['homeTeam:id,team_name', 'awayTeam:id,team_name', 'tournament:id,league_id,tournament_name,sport'])
            ->asPlayed();
    }

    public function isCaptainedBy(User $user): bool
    {
        return $this->captain_user_id === $user->id;
    }

    /**
     * Whether the user plays on this team (players who were dropped don't).
     */
    public function hasMember(User $user): bool
    {
        return $this->members()->where('user_id', $user->id)->exists();
    }
}
