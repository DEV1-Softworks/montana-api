<?php

namespace App\Models;

use App\Enums\LeagueTimezone;
use Database\Factories\LeagueFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class League extends Model
{
    /** @use HasFactory<LeagueFactory> */
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'responsible_user_id',
        'league_name',
        'address',
        'latitude',
        'longitude',
        'timezone',
    ];

    // A league that doesn't say plays in the usual time zone.
    protected $attributes = [
        'timezone' => LeagueTimezone::DEFAULT->value,
    ];

    protected function casts(): array
    {
        return [
            'responsible_user_id' => 'integer',
            'timezone' => LeagueTimezone::class,
        ];
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function responsible(): BelongsTo
    {
        return $this->belongsTo(User::class, 'responsible_user_id');
    }

    /**
     * Whether the user is responsible for the league: the only one who may
     * change or delete it.
     */
    public function isManagedBy(User $user): bool
    {
        return $this->responsible_user_id === $user->id;
    }

    /**
     * @return HasMany<Tournament, $this>
     */
    public function tournaments(): HasMany
    {
        return $this->hasMany(Tournament::class, 'league_id', 'id');
    }
}
