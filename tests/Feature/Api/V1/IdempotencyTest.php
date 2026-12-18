<?php

namespace Tests\Feature\Api\V1;

use App\Http\Middleware\HandleIdempotencyKey;
use App\Models\IdempotencyKey;
use App\Models\Team;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class IdempotencyTest extends TestCase
{
    use RefreshDatabase;

    private static int $calls = 0;

    protected function setUp(): void
    {
        parent::setUp();

        self::$calls = 0;
    }

    private function teamPayload(array $overrides = []): array
    {
        return array_merge(['team_name' => 'Team Rex', 'sport' => 1, 'foundation_date' => '2023-08-19'], $overrides);
    }

    private function createTeam(string $key, array $payload = [])
    {
        return $this->postJson('/api/v1/teams', $this->teamPayload($payload), ['Idempotency-Key' => $key]);
    }

    /** A route behind the middleware that counts how often it really runs. */
    private function countingRoute(array $middleware, int $status = 200): string
    {
        Route::middleware(['api', ...$middleware])->post('api/test/idempotency', function () use ($status) {
            self::$calls++;

            return response()->json(['success' => $status < 300, 'call' => self::$calls], $status);
        });

        return '/api/test/idempotency';
    }

    public function test_a_retried_write_is_not_run_twice(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $first = $this->createTeam('key-1')->assertOk()->assertHeaderMissing(HandleIdempotencyKey::REPLAYED_HEADER);
        $retry = $this->createTeam('key-1')->assertOk()->assertHeader(HandleIdempotencyKey::REPLAYED_HEADER, 'true');

        $this->assertSame($first->getContent(), $retry->getContent());
        $this->assertSame('application/json', $retry->headers->get('Content-Type'));
        $this->assertSame(1, Team::count());
    }

    public function test_writes_without_a_key_work_as_before(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/teams', $this->teamPayload())->assertOk();
        $this->postJson('/api/v1/teams', $this->teamPayload())->assertOk();

        $this->assertSame(2, Team::count());
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_a_key_cannot_be_reused_for_a_different_request(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $this->createTeam('key-1')->assertOk();

        $this->createTeam('key-1', ['team_name' => 'Lobos'])
            ->assertStatus(422)
            ->assertJson(['success' => false]);

        $team = Team::firstOrFail();
        $this->putJson("/api/v1/teams/{$team->id}", $this->teamPayload(), ['Idempotency-Key' => 'key-1'])
            ->assertStatus(422);

        $this->assertSame(1, Team::count());
        $this->assertDatabaseMissing('teams', ['team_name' => 'Lobos']);
    }

    public function test_each_user_has_their_own_keys(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $this->createTeam('shared-key')->assertOk();

        Sanctum::actingAs(User::factory()->create());
        $this->createTeam('shared-key')->assertOk()->assertHeaderMissing(HandleIdempotencyKey::REPLAYED_HEADER);

        $this->assertSame(2, Team::count());
    }

    public function test_keys_are_compared_exactly(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->createTeam('key-a')->assertOk();
        $this->createTeam('KEY-A')->assertOk()->assertHeaderMissing(HandleIdempotencyKey::REPLAYED_HEADER);

        $this->assertSame(2, Team::count());
    }

    public function test_a_rejected_request_is_not_remembered(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->createTeam('key-1', ['team_name' => ''])->assertStatus(400);
        $this->assertSame(0, IdempotencyKey::count());

        // The rejected request changed nothing: the key is free to run again.
        $this->createTeam('key-1')->assertOk()->assertHeaderMissing(HandleIdempotencyKey::REPLAYED_HEADER);
        $this->assertSame(1, Team::count());
    }

    public function test_a_server_error_is_not_remembered(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $route = $this->countingRoute(['auth:sanctum', 'idempotent'], 500);

        $this->postJson($route, [], ['Idempotency-Key' => 'key-1'])->assertStatus(500);
        $this->postJson($route, [], ['Idempotency-Key' => 'key-1'])->assertStatus(500);

        $this->assertSame(2, self::$calls);
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_a_retry_while_the_first_request_runs_is_asked_to_wait(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $this->createTeam('key-1')->assertOk();
        // As if the first request were still running.
        IdempotencyKey::query()->update(['response_status' => null, 'response_body' => null]);

        $this->createTeam('key-1')
            ->assertStatus(409)
            ->assertHeader('Retry-After', (string) HandleIdempotencyKey::RETRY_AFTER_SECONDS)
            ->assertJson(['success' => false]);

        $this->assertSame(1, Team::count());
    }

    public function test_a_request_that_died_midway_frees_its_key(): void
    {
        Sanctum::actingAs(User::factory()->create());
        $route = $this->countingRoute(['auth:sanctum', 'idempotent']);
        $this->postJson($route, [], ['Idempotency-Key' => 'key-1'])->assertOk();
        IdempotencyKey::query()->update([
            'response_status' => null,
            'updated_at' => now()->subSeconds(HandleIdempotencyKey::ABANDONED_AFTER_SECONDS + 1),
        ]);

        $this->postJson($route, [], ['Idempotency-Key' => 'key-1'])
            ->assertOk()
            ->assertJson(['call' => 2])
            ->assertHeaderMissing(HandleIdempotencyKey::REPLAYED_HEADER);

        $this->assertSame(1, IdempotencyKey::count());
        $this->assertTrue(IdempotencyKey::firstOrFail()->isComplete());
    }

    #[DataProvider('invalidKeys')]
    public function test_invalid_keys_are_rejected(string $key): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->createTeam($key)
            ->assertStatus(400)
            ->assertJsonValidationErrors(['idempotency_key'], 'error');

        $this->assertSame(0, Team::count());
    }

    public static function invalidKeys(): array
    {
        return [
            'empty' => [''],
            'with a space' => ['two words'],
            'not ASCII' => ['clave-ñ'],
            'too long' => [str_repeat('a', 256)],
        ];
    }

    public function test_reads_ignore_the_key(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson('/api/v1/teams', ['Idempotency-Key' => 'key-1'])->assertOk();

        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_requests_without_a_signed_in_user_ignore_the_key(): void
    {
        $route = $this->countingRoute(['idempotent']);

        $this->postJson($route, [], ['Idempotency-Key' => 'key-1'])->assertOk();
        $this->postJson($route, [], ['Idempotency-Key' => 'key-1'])->assertOk();

        $this->assertSame(2, self::$calls);
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_old_keys_are_forgotten(): void
    {
        $user = User::factory()->create();
        $make = fn (string $key, int $daysAgo) => IdempotencyKey::query()->insert([
            'user_id' => $user->id,
            'key_hash' => hash('sha256', $key),
            'fingerprint' => str_repeat('0', 64),
            'response_status' => 200,
            'response_body' => '{}',
            'created_at' => now()->subDays($daysAgo),
            'updated_at' => now()->subDays($daysAgo),
        ]);
        $make('old', IdempotencyKey::RETENTION_DAYS + 1);
        $make('recent', IdempotencyKey::RETENTION_DAYS - 1);

        $this->artisan('model:prune', ['--model' => [IdempotencyKey::class]])->assertSuccessful();

        $this->assertSame([hash('sha256', 'recent')], IdempotencyKey::pluck('key_hash')->all());
    }

    public function test_forgetting_old_keys_is_scheduled_daily(): void
    {
        $this->artisan('schedule:list')
            ->expectsOutputToContain('model:prune')
            ->assertSuccessful();
    }
}
