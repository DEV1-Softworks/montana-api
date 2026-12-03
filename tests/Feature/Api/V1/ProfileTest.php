<?php

namespace Tests\Feature\Api\V1;

use App\Models\Profile;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ProfileTest extends TestCase
{
    use RefreshDatabase;

    private function profilePayload(array $overrides = []): array
    {
        return array_merge([
            'first_name' => 'Juan',
            'last_name' => 'Pérez',
            'birth_date' => '1987-10-10',
            'bloodtype' => 1,
            'phone' => '5512345678',
            'gender' => 1,
            'country' => 52,
            'state' => 9,
        ], $overrides);
    }

    public function test_user_can_create_their_profile(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', $this->profilePayload())
            ->assertOk()
            ->assertJson(['success' => true]);

        $this->assertDatabaseHas('profile', [
            'user_id' => $user->id,
            'first_name' => 'Juan',
            'country' => 52,
            'state' => 9,
        ]);
    }

    public function test_posting_again_updates_the_existing_profile(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        Profile::factory()->for($user)->create(['first_name' => 'Viejo']);

        $this->postJson('/api/v1/user/profile', $this->profilePayload(['first_name' => 'Nuevo']))
            ->assertOk();

        $this->assertDatabaseCount('profile', 1);
        $this->assertDatabaseHas('profile', ['user_id' => $user->id, 'first_name' => 'Nuevo']);
    }

    public function test_profile_cannot_be_assigned_to_another_user(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $victim = User::factory()->create();

        $this->postJson('/api/v1/user/profile', $this->profilePayload(['user_id' => $victim->id]))
            ->assertOk();

        $this->assertDatabaseHas('profile', ['user_id' => $user->id]);
        $this->assertDatabaseMissing('profile', ['user_id' => $victim->id]);
    }

    public function test_profile_validation_fails_with_empty_payload(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', [])
            ->assertStatus(400)
            ->assertJsonValidationErrors(
                ['first_name', 'last_name', 'birth_date', 'bloodtype', 'phone', 'gender', 'country', 'state'],
                'error'
            );
    }

    public function test_profile_returns_404_when_user_has_no_profile(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->getJson('/api/v1/user/profile')
            ->assertNotFound()
            ->assertJson(['success' => false]);
    }

    public function test_profile_returns_the_user_with_their_profile(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        Profile::factory()->for($user)->create(['first_name' => 'Juan']);

        $this->getJson('/api/v1/user/profile')
            ->assertOk()
            ->assertJsonPath('data.id', $user->id)
            ->assertJsonPath('data.email', $user->email)
            ->assertJsonPath('data.profile.first_name', 'Juan')
            ->assertJsonMissingPath('data.password');
    }

    public function test_profile_lookup_uses_the_user_id_not_the_profile_id(): void
    {
        $userWithoutProfile = User::factory()->create();
        $otherProfile = Profile::factory()->create();

        // The other user's profile shares its primary key with our user's id,
        // so a lookup by profile id would wrongly find it.
        $this->assertSame($userWithoutProfile->id, $otherProfile->id);

        Sanctum::actingAs($userWithoutProfile);

        $this->getJson('/api/v1/user/profile')->assertNotFound();
    }
}
