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
            'about me too long' => [['about_me' => str_repeat('a', 256)], 'about_me'],
            'about me as a list' => [['about_me' => ['hola']], 'about_me'],
            'picture over http' => [['url_profile_picture' => 'http://example.com/ana.jpg'], 'url_profile_picture'],
            'picture as a script' => [['url_profile_picture' => 'javascript:alert(1)'], 'url_profile_picture'],
            'picture link too long' => [['url_profile_picture' => 'https://example.com/'.str_repeat('a', 236)], 'url_profile_picture'],
            'WhatsApp with 9 digits' => [['whatsapp_number' => '551234567'], 'whatsapp_number'],
            'WhatsApp with 11 digits' => [['whatsapp_number' => '55123456789'], 'whatsapp_number'],
            'WhatsApp with dashes' => [['whatsapp_number' => '55-1234-5678'], 'whatsapp_number'],
            'WhatsApp as a number' => [['whatsapp_number' => 5512345678], 'whatsapp_number'],
            'Instagram without https' => [['instagram_url' => 'instagram.com/ana'], 'instagram_url'],
            'Instagram over http' => [['instagram_url' => 'http://www.instagram.com/ana'], 'instagram_url'],
            'Instagram on another site' => [['instagram_url' => 'https://example.com/ana'], 'instagram_url'],
            'Instagram look-alike' => [['instagram_url' => 'https://notinstagram.com/ana'], 'instagram_url'],
            'Instagram inside another site' => [['instagram_url' => 'https://instagram.com.example.com/ana'], 'instagram_url'],
            'Instagram as a script' => [['instagram_url' => 'javascript://instagram.com/%0aalert(1)'], 'instagram_url'],
            'TikTok on another site' => [['tiktok_url' => 'https://example.com/@ana'], 'tiktok_url'],
            'TikTok without https' => [['tiktok_url' => 'tiktok.com/@ana'], 'tiktok_url'],
            'TikTok as a list' => [['tiktok_url' => ['https://www.tiktok.com/@ana']], 'tiktok_url'],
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

    public function test_optional_fields_are_saved_and_null_clears_them(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        $optional = [
            'about_me' => str_repeat('a', 255),
            'url_profile_picture' => 'https://example.com/fotos/ana.jpg',
            'whatsapp_number' => '5512345678',
            'instagram_url' => 'https://www.instagram.com/ana',
            'tiktok_url' => 'https://www.tiktok.com/@ana',
        ];

        $this->postJson('/api/v1/user/profile', $this->profilePayload($optional))
            ->assertOk()
            ->assertJsonPath('data.profile.whatsapp_number', '5512345678');
        $this->assertDatabaseHas('profile', ['user_id' => $user->id, ...$optional]);

        $cleared = array_map(fn () => null, $optional);

        $this->postJson('/api/v1/user/profile', $this->profilePayload($cleared))->assertOk();
        $this->assertDatabaseHas('profile', ['user_id' => $user->id, ...$cleared]);
    }

    public function test_saving_without_the_optional_fields_keeps_them(): void
    {
        $user = Sanctum::actingAs(User::factory()->create());
        Profile::factory()->for($user)->create(['whatsapp_number' => '5512345678']);

        $this->postJson('/api/v1/user/profile', $this->profilePayload())->assertOk();

        $this->assertDatabaseHas('profile', ['user_id' => $user->id, 'whatsapp_number' => '5512345678']);
    }

    public function test_instagram_and_tiktok_links_may_use_their_subdomains(): void
    {
        Sanctum::actingAs(User::factory()->create());

        foreach ([
            ['instagram_url' => 'https://instagram.com/ana', 'tiktok_url' => 'https://tiktok.com/@ana'],
            ['instagram_url' => 'https://WWW.Instagram.com/ana/', 'tiktok_url' => 'https://vm.tiktok.com/ZMabc123/'],
            ['instagram_url' => 'https://www.instagram.com/ana?igsh=abc', 'tiktok_url' => 'https://m.tiktok.com/@ana'],
        ] as $links) {
            $this->postJson('/api/v1/user/profile', $this->profilePayload($links))->assertOk();
        }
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
