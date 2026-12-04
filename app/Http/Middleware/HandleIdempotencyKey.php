<?php

namespace App\Http\Middleware;

use App\Models\IdempotencyKey;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Makes writes safe to retry.
 *
 * Clients on weak mobile signal often lose the response to a request the
 * API did process, and send it again. When a write carries an
 * Idempotency-Key header, the first request runs and its successful
 * response is saved; a retry with the same key and the same request gets
 * that response back (marked with Idempotent-Replayed: true) instead of
 * running again.
 *
 * - Keys belong to the signed-in user, and are remembered for
 *   IdempotencyKey::RETENTION_DAYS.
 * - The same key with a different method, path or body: 422.
 * - The same key while the first request is still running: 409, with
 *   Retry-After.
 * - Only successful (2xx) responses are saved. A failed request changed
 *   nothing, so a retry simply runs again.
 * - Requests without the header, reads and guests are not affected.
 *
 * Follows the IETF draft "The Idempotency-Key HTTP Header Field".
 */
class HandleIdempotencyKey
{
    public const HEADER = 'Idempotency-Key';

    public const REPLAYED_HEADER = 'Idempotent-Replayed';

    /** A request still marked as running after this long is taken to have died. */
    public const ABANDONED_AFTER_SECONDS = 60;

    /** Seconds a client should wait before retrying a request that is still running. */
    public const RETRY_AFTER_SECONDS = 2;

    public function handle(Request $request, Closure $next): Response
    {
        $key = $request->header(self::HEADER);
        $userId = $request->user()?->getAuthIdentifier();

        if ($key === null || $userId === null || $request->isMethodSafe()) {
            return $next($request);
        }

        if (! preg_match('/^[\x21-\x7E]{1,255}$/', $key)) {
            return new JsonResponse([
                'success' => false,
                'error' => [
                    'idempotency_key' => ['El encabezado Idempotency-Key debe tener de 1 a 255 caracteres ASCII visibles.'],
                ],
            ], 400);
        }

        $keyHash = hash('sha256', $key);
        $fingerprint = hash('sha256', $request->method()."\n".$request->path()."\n".$request->getContent());

        $claimed = $this->claim($userId, $keyHash, $fingerprint);

        if ($claimed === null) {
            $record = $this->find($userId, $keyHash);

            if ($record !== null && ! $this->isAbandoned($record)) {
                return $this->answerFrom($record, $fingerprint);
            }

            // The earlier request ended without saving a response, or died
            // mid-way: this one can take the key.
            if ($record !== null) {
                $this->releaseAbandoned($record);
            }

            $claimed = $this->claim($userId, $keyHash, $fingerprint);

            if ($claimed === null) {
                return $this->stillRunning();
            }
        }

        $response = null;

        try {
            $response = $next($request);
        } finally {
            $this->finish($claimed, $response);
        }

        return $response;
    }

    /**
     * Take the key for this request. Atomic: of two requests racing, only
     * one gets it. Returns the claimed record, or null if the key is taken.
     */
    private function claim(int|string $userId, string $keyHash, string $fingerprint): ?IdempotencyKey
    {
        $now = now();

        $inserted = IdempotencyKey::query()->insertOrIgnore([
            'user_id' => $userId,
            'key_hash' => $keyHash,
            'fingerprint' => $fingerprint,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return $inserted === 1 ? $this->find($userId, $keyHash) : null;
    }

    private function find(int|string $userId, string $keyHash): ?IdempotencyKey
    {
        return IdempotencyKey::query()
            ->where('user_id', $userId)
            ->where('key_hash', $keyHash)
            ->first();
    }

    private function isAbandoned(IdempotencyKey $record): bool
    {
        return ! $record->isComplete()
            && $record->updated_at->lt(now()->subSeconds(self::ABANDONED_AFTER_SECONDS));
    }

    private function releaseAbandoned(IdempotencyKey $record): void
    {
        // Only if it is still abandoned: another retry may have taken it.
        IdempotencyKey::query()
            ->whereKey($record->getKey())
            ->whereNull('response_status')
            ->where('updated_at', '<', now()->subSeconds(self::ABANDONED_AFTER_SECONDS))
            ->delete();
    }

    private function answerFrom(IdempotencyKey $record, string $fingerprint): Response
    {
        if (! hash_equals($record->fingerprint, $fingerprint)) {
            return new JsonResponse([
                'success' => false,
                'message' => 'Esta Idempotency-Key ya se usó para una solicitud diferente.',
            ], 422);
        }

        if (! $record->isComplete()) {
            return $this->stillRunning();
        }

        return response($record->response_body ?? '', $record->response_status, array_filter([
            'Content-Type' => $record->response_content_type,
            self::REPLAYED_HEADER => 'true',
        ]));
    }

    private function stillRunning(): JsonResponse
    {
        return new JsonResponse([
            'success' => false,
            'message' => 'Una solicitud con esta Idempotency-Key todavía se está procesando. Inténtalo de nuevo en un momento.',
        ], 409, ['Retry-After' => (string) self::RETRY_AFTER_SECONDS]);
    }

    /**
     * Save a successful response for retries; otherwise free the key so a
     * retry runs again. Only touches the record this request claimed, in
     * case it ran so long that a retry took the key over.
     */
    private function finish(IdempotencyKey $claimed, ?Response $response): void
    {
        $record = IdempotencyKey::query()
            ->whereKey($claimed->getKey())
            ->whereNull('response_status');

        $content = $response?->getContent();

        if ($response !== null && $response->isSuccessful() && is_string($content)) {
            $record->update([
                'response_status' => $response->getStatusCode(),
                'response_body' => $content,
                'response_content_type' => $response->headers->get('Content-Type'),
                'updated_at' => now(),
            ]);

            return;
        }

        $record->delete();
    }
}
