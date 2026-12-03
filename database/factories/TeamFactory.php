<?php

namespace Database\Factories;

use App\Models\Team;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<Team>
 */
class TeamFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'captain_user_id' => User::factory(),
            'team_name' => 'Team '.fake()->unique()->lastName(),
            'foundation_date' => fake()->date(),
            'brochure' => fake()->sentence(),
        ];
    }
}
