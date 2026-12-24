<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A team's place in a tournament.
 */
class TournamentTeam extends Model
{
    protected $fillable = [
        'tournament_id',
        'team_id',
        'group_number',
    ];

    protected function casts(): array
    {
        return [
            'tournament_id' => 'integer',
            'team_id' => 'integer',
            'group_number' => 'integer',
        ];
    }

    /**
     * @return BelongsTo<Tournament, $this>
     */
    public function tournament(): BelongsTo
    {
        return $this->belongsTo(Tournament::class);
    }

    /**
     * @return BelongsTo<Team, $this>
     */
    public function team(): BelongsTo
    {
        return $this->belongsTo(Team::class);
    }
}
