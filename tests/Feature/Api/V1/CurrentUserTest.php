<?php

namespace Tests\Feature\Api\V1;

use App\Models\Profile;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class CurrentUserTest extends TestCase
{
    use RefreshDatabase;

    public function test_returns_the_signed_in_user_before_they_create_a_profile(): void
    {
        $user = Sanctum::actingAs(User::factory()->create(['name' => 'Ana']));

        $this->getJson('/api/v1/user')
            ->assertOk()
            ->assertJson(['success' => true])
            ->assertJsonPath('data.id', $user->id)
            ->assertJsonPath('data.name', 'Ana')
            ->assertJsonPath('data.email', $user->email)
            ->assertJsonPath('data.profile', null)
            ->assertJsonMissingPath('data.password')
            ->assertJsonMissingPath('data.remember_token');
    }

    public function test_includes_the_profile_once_they_have_one(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        Profile::factory()->for($user)->create(['first_name' => 'Ana', 'last_name' => 'López']);

        $this->getJson('/api/v1/user')
            ->assertOk()
            ->assertJsonPath('data.id', $user->id)
            ->assertJsonPath('data.profile.first_name', 'Ana')
            ->assertJsonPath('data.profile.last_name', 'López');
    }

    public function test_never_returns_someone_else_s_profile(): void
    {
        $user = User::factory()->create();
        $otherProfile = Profile::factory()->create();

        // The other user's profile shares its primary key with our user's id,
        // so a lookup by profile id would wrongly find it.
        $this->assertSame($user->id, $otherProfile->id);

        Sanctum::actingAs($user);

        $this->getJson('/api/v1/user')
            ->assertOk()
            ->assertJsonPath('data.id', $user->id)
            ->assertJsonPath('data.profile', null);
    }

    public function test_requires_a_signed_in_user(): void
    {
        $this->getJson('/api/v1/user')->assertUnauthorized();
    }
}
