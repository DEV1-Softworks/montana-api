<?php

namespace App\Models;

use App\Enums\Sport;
use Database\Factories\TeamFactory;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Team extends Model
{
    /** @use HasFactory<TeamFactory> */
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'captain_user_id',
        'team_name',
        'sport',
        'team_logo',
        'foundation_date',
        'brochure',
    ];

    protected function casts(): array
    {
        return [
            'captain_user_id' => 'integer',
            'sport' => Sport::class,
        ];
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
