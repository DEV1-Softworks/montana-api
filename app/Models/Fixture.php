<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Scope;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A match in a tournament's schedule. Its teams and round are set when the
 * schedule is made; its day, time and field can change. Its scores are null
 * until it has a result.
 */
class Fixture extends Model
{
    protected $fillable = [
        'tournament_id',
        'round',
        'home_team_id',
        'away_team_id',
        'match_date',
        'match_time',
        'field_name',
        'home_score',
        'away_score',
        'no_show_team_id',
    ];

    // Its teams are sent by name instead (see homeTeam). A schedule can be
    // hundreds of matches long, and phones load it on a weak signal.
    protected $hidden = [
        'home_team_id',
        'away_team_id',
        'created_at',
        'updated_at',
    ];

    protected function casts(): array
    {
        return [
            'tournament_id' => 'integer',
            'round' => 'integer',
            'home_team_id' => 'integer',
            'away_team_id' => 'integer',
            'match_date' => 'date:Y-m-d',
            'home_score' => 'integer',
            'away_score' => 'integer',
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
     * @param  Builder<Fixture>  $query
     */
    #[Scope]
    protected function withResult(Builder $query): void
    {
        $query->whereNotNull('home_score');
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
