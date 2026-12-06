<?php

namespace Database\Factories;

use App\Enums\BloodType;
use App\Enums\Country;
use App\Enums\Gender;
use App\Enums\MexicanState;
use App\Models\Profile;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<Profile>
 */
class ProfileFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'user_id' => User::factory(),
            'first_name' => fake()->firstName(),
            'last_name' => fake()->lastName(),
            'birth_date' => fake()->date(max: '-18 years'),
            'bloodtype' => fake()->randomElement(BloodType::cases())->value,
            'phone' => fake()->phoneNumber(),
            'gender' => fake()->randomElement(Gender::cases())->value,
            'country' => Country::Mexico->value,
            'state' => fake()->randomElement(MexicanState::cases())->value,
        ];
    }
}
