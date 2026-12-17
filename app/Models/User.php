<?php

namespace App\Models;

use App\Notifications\ResetPassword;
use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Str;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    /**
     * Shortest password an account may choose, on registering or resetting
     * it. Signing in doesn't check it, so accounts created before it was
     * added still sign in.
     */
    public const MIN_PASSWORD_LENGTH = 8;

    /**
     * The attributes that are mass assignable.
     *
     * @var list<string>
     */
    protected $fillable = [
        'name',
        'email',
        'password',
    ];

    /**
     * The attributes that should be hidden for serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'password',
        'remember_token',
    ];

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
        ];
    }

    /**
     * Emails the link to choose a new password, in Montana's own words.
     *
     * @param  string  $token
     */
    public function sendPasswordResetNotification(#[\SensitiveParameter] $token): void
    {
        $this->notify(new ResetPassword($token));
    }

    /**
     * @return HasOne<Profile, $this>
     */
    public function profile(): HasOne
    {
        return $this->hasOne(Profile::class);
    }

    /**
     * Emails are kept as typed at sign-up, so "Ana@Example.com" finds
     * "ana@example.com" too, whatever the database's collation.
     */
    public static function findByEmail(string $email): ?self
    {
        return self::whereRaw('lower(email) = ?', [Str::lower($email)])->first();
    }

    /**
     * What other users may see of this user: their names, never their
     * email, phone or other profile details. `first_name` and `last_name`
     * come from the profile and are null until the user creates one.
     *
     * @return array{id: int, name: string, first_name: ?string, last_name: ?string}
     */
    public function toPublicArray(): array
    {
        return [
            'id' => $this->id,
            'name' => $this->name,
            'first_name' => $this->profile?->first_name,
            'last_name' => $this->profile?->last_name,
        ];
    }

    /**
     * Teams this user captains.
     *
     * @return HasMany<Team, $this>
     */
    public function captainedTeams(): HasMany
    {
        return $this->hasMany(Team::class, 'captain_user_id');
    }
}
