<?php

namespace Tests\Feature\Api\V1;

use App\Enums\BloodType;
use App\Enums\Gender;
use App\Enums\MexicanState;
use App\Models\Profile;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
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

    public function test_saving_answers_with_the_user_as_get_user_does(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $saved = $this->postJson('/api/v1/user/profile', $this->profilePayload())
            ->assertOk()
            ->assertJsonPath('data.profile.first_name', 'Juan')
            ->assertJsonPath('data.profile.birth_date', '1987-10-10')
            ->assertJsonMissingPath('data.password')
            ->json('data');

        $this->assertSame($this->getJson('/api/v1/user')->json('data'), $saved);
    }

    public function test_blood_type_is_sent_back_as_a_number(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', $this->profilePayload(['bloodtype' => 8]))
            ->assertJsonPath('data.profile.bloodtype', 8);

        // Stored in a text column, read back as the code it is.
        $this->assertSame('8', Profile::where('user_id', $user->id)->toBase()->value('bloodtype'));
        $this->getJson('/api/v1/user')->assertJsonPath('data.profile.bloodtype', 8);
    }

    public function test_every_code_on_the_lists_is_accepted(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());

        foreach (BloodType::cases() as $bloodType) {
            $this->postJson('/api/v1/user/profile', $this->profilePayload(['bloodtype' => $bloodType->value]))
                ->assertOk();
        }

        foreach (Gender::cases() as $gender) {
            $this->postJson('/api/v1/user/profile', $this->profilePayload(['gender' => $gender->value]))
                ->assertOk();
        }

        foreach (MexicanState::cases() as $state) {
            $this->postJson('/api/v1/user/profile', $this->profilePayload(['state' => $state->value]))
                ->assertOk();
        }

        $this->assertDatabaseHas('profile', ['user_id' => $user->id, 'state' => MexicanState::Zacatecas->value]);
    }

    public function test_codes_may_come_as_text(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', $this->profilePayload([
            'bloodtype' => '7',
            'gender' => '2',
            'country' => '52',
            'state' => '19',
        ]))
            ->assertOk()
            ->assertJsonPath('data.profile.bloodtype', 7)
            ->assertJsonPath('data.profile.gender', 2)
            ->assertJsonPath('data.profile.state', 19);
    }

    public function test_someone_born_today_can_save_their_profile(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', $this->profilePayload(['birth_date' => now()->toDateString()]))
            ->assertOk();
    }

    /**
     * @return array<string, array{0: array<string, mixed>, 1: string}>
     */
    public static function invalidProfiles(): array
    {
        return [
            'blood type below the list' => [['bloodtype' => 0], 'bloodtype'],
            'blood type past the list' => [['bloodtype' => 9], 'bloodtype'],
            'blood type by name' => [['bloodtype' => 'O+'], 'bloodtype'],
            'blood type with decimals' => [['bloodtype' => 1.5], 'bloodtype'],
            'gender below the list' => [['gender' => 0], 'gender'],
            'gender past the list' => [['gender' => 3], 'gender'],
            'country other than Mexico' => [['country' => 1], 'country'],
            'Mexico by its ISO code' => [['country' => 484], 'country'],
            'state below the list' => [['state' => 0], 'state'],
            'state past the list' => [['state' => 33], 'state'],
            'born in the future' => [['birth_date' => '2999-01-01'], 'birth_date'],
            'first name too long' => [['first_name' => str_repeat('a', 256)], 'first_name'],
            'last name too long' => [['last_name' => str_repeat('a', 256)], 'last_name'],
            'phone too long' => [['phone' => str_repeat('5', 256)], 'phone'],
            'phone as a number' => [['phone' => 5512345678], 'phone'],
        ];
    }

    #[DataProvider('invalidProfiles')]
    public function test_profile_is_checked_before_saving(array $overrides, string $field): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', $this->profilePayload($overrides))
            ->assertStatus(400)
            ->assertJsonValidationErrors($field, 'error');

        $this->assertDatabaseCount('profile', 0);
    }

    public function test_names_of_up_to_255_characters_are_accepted(): void
    {
        Sanctum::actingAs(User::factory()->create());

        $this->postJson('/api/v1/user/profile', $this->profilePayload([
            'first_name' => str_repeat('a', 255),
            'last_name' => str_repeat('b', 255),
        ]))->assertOk();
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
