<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A captain's invitation to play on their team, waiting for the player's
 * answer. There is one at most for each player on each team, so it is
 * known by the two of them.
 */
class TeamInvitation extends Model
{
    protected $fillable = [
        'team_id',
        'user_id',
    ];

    protected function casts(): array
    {
        return [
            'team_id' => 'integer',
            'user_id' => 'integer',
        ];
    }

    /**
     * @return BelongsTo<Team, $this>
     */
    public function team(): BelongsTo
    {
        return $this->belongsTo(Team::class);
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
