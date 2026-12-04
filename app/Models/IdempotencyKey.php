<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * An Idempotency-Key a user sent with a write, and the response to replay
 * when the same request is retried. See App\Http\Middleware\HandleIdempotencyKey.
 *
 * @property int $id
 * @property int $user_id
 * @property string $key_hash
 * @property string $fingerprint
 * @property int|null $response_status
 * @property string|null $response_body
 * @property string|null $response_content_type
 * @property Carbon $created_at
 * @property Carbon $updated_at
 */
class IdempotencyKey extends Model
{
    use MassPrunable;

    /**
     * How long keys are remembered. A phone can lose the response, then go
     * days without signal before its retry gets through.
     */
    public const RETENTION_DAYS = 7;

    protected $fillable = [
        'user_id',
        'key_hash',
        'fingerprint',
        'response_status',
        'response_body',
        'response_content_type',
    ];

    protected function casts(): array
    {
        return [
            'user_id' => 'integer',
            'response_status' => 'integer',
        ];
    }

    public function isComplete(): bool
    {
        return $this->response_status !== null;
    }

    /** @return Builder<static> */
    public function prunable(): Builder
    {
        return static::where('created_at', '<', now()->subDays(self::RETENTION_DAYS));
    }
}
