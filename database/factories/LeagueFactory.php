<?php

namespace Database\Factories;

use App\Models\League;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<League>
 */
class LeagueFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'responsible_user_id' => User::factory(),
            'league_name' => 'Liga '.fake()->unique()->city(),
            'address' => fake()->address(),
            'latitude' => (string) fake()->latitude(),
            'longitude' => (string) fake()->longitude(),
        ];
    }
}
