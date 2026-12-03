<?php

namespace Database\Factories;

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
            'bloodtype' => fake()->numberBetween(1, 8),
            'phone' => fake()->phoneNumber(),
            'gender' => fake()->numberBetween(1, 2),
            'country' => 1,
            'state' => 1,
        ];
    }
}
