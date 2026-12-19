<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * What a player did in a match: what they scored and the cards they were
 * shown. Noting it is optional, so only players with something to their
 * name have one.
 */
class FixturePlayer extends Model
{
    protected $fillable = [
        'fixture_id',
        'team_id',
        'user_id',
        'scores',
        'yellow_cards',
        'red_card',
    ];

    protected function casts(): array
    {
        return [
            'fixture_id' => 'integer',
            'team_id' => 'integer',
            'user_id' => 'integer',
            'scores' => 'integer',
            'yellow_cards' => 'integer',
            'red_card' => 'boolean',
        ];
    }

    /**
     * @return BelongsTo<Fixture, $this>
     */
    public function fixture(): BelongsTo
    {
        return $this->belongsTo(Fixture::class);
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
