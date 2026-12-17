<?php

namespace App\Models;

use App\Enums\TournamentFormat;
use Database\Factories\TournamentFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Tournament extends Model
{
    /** @use HasFactory<TournamentFactory> */
    use HasFactory, SoftDeletes;

    protected $fillable = [
        'league_id',
        'tournament_name',
        'description',
        'rules_url',
        'start_date',
        'format',
    ];

    protected function casts(): array
    {
        return [
            'start_date' => 'date:Y-m-d',
            'format' => TournamentFormat::class,
        ];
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
}
