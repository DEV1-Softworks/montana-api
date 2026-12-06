<?php

namespace App\Models;

use Database\Factories\ProfileFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Profile extends Model
{
    /** @use HasFactory<ProfileFactory> */
    use HasFactory;

    /**
     * Fields a user may set on their own profile (everything but user_id).
     */
    public const EDITABLE_FIELDS = [
        'first_name',
        'last_name',
        'birth_date',
        'bloodtype',
        'phone',
        'gender',
        'country',
        'state',
        'about_me',
        'url_profile_picture',
        'whatsapp_number',
        'instagram_url',
        'tiktok_url',
    ];

    protected $table = 'profile';

    protected $fillable = [
        'user_id',
        ...self::EDITABLE_FIELDS,
    ];

    protected function casts(): array
    {
        return [
            'birth_date' => 'date:Y-m-d',
            // A string column, but a code like the others (see App\Enums\BloodType).
            'bloodtype' => 'integer',
        ];
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
