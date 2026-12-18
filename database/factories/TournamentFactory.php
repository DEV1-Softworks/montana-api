<?php

namespace Database\Factories;

use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Models\League;
use App\Models\Tournament;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends Factory<Tournament>
 */
class TournamentFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'league_id' => League::factory(),
            'tournament_name' => 'Torneo '.fake()->unique()->word(),
            'sport' => Sport::Soccer,
            'description' => fake()->sentence(),
            'rules_url' => fake()->url(),
            'start_date' => fake()->date(),
            'format' => fake()->randomElement(TournamentFormat::cases()),
        ];
    }
}
