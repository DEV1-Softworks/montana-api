<?php

namespace App\Models;

use App\Enums\TournamentFormat;
use Closure;
use Database\Factories\TournamentFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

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
     * A tournament that exists, in a league that does too, or null.
     * Deleting a league leaves nobody to manage its tournaments, so they
     * count as gone with it.
     */
    public static function findActive(int $id): ?self
    {
        return self::whereHas('league')->with('league')->find($id);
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
     * The matches in its schedule.
     *
     * @return HasMany<Fixture, $this>
     */
    public function fixtures(): HasMany
    {
        return $this->hasMany(Fixture::class);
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
