<?php

namespace Tests\Unit\Enums;

use App\Enums\Stage;
use PHPUnit\Framework\TestCase;

class StageTest extends TestCase
{
    /**
     * Saved matches keep theirs, and so do the copies phones have.
     */
    public function test_the_codes_stay_as_they_are(): void
    {
        $this->assertSame(
            ['Regular' => 1, 'RoundOf16' => 2, 'Quarterfinals' => 3, 'Semifinals' => 4, 'Final' => 5, 'ThirdPlace' => 6],
            array_column(Stage::cases(), 'value', 'name'),
        );
    }

    public function test_playoffs_start_at_the_stage_for_their_teams(): void
    {
        $this->assertSame(Stage::RoundOf16, Stage::startingWith(16));
        $this->assertSame(Stage::Quarterfinals, Stage::startingWith(8));
        $this->assertSame(Stage::Semifinals, Stage::startingWith(4));
        // Two teams play the final, not for third place.
        $this->assertSame(Stage::Final, Stage::startingWith(2));
        $this->assertNull(Stage::startingWith(6));
    }

    /**
     * As the app names them (see roundName in pwa/src/api/fixtures.ts).
     */
    public function test_a_match_is_named_by_its_round_or_its_stage(): void
    {
        $this->assertSame(
            ['Jornada 3', 'Octavos de final', 'Cuartos de final', 'Semifinales', 'Final', 'Tercer lugar'],
            array_map(fn (Stage $stage): string => $stage->matchName(3), Stage::cases()),
        );
    }

    public function test_winners_go_on_up_to_the_final(): void
    {
        $this->assertSame(Stage::Quarterfinals, Stage::RoundOf16->next());
        $this->assertSame(Stage::Final, Stage::Semifinals->next());

        foreach ([Stage::Regular, Stage::Final, Stage::ThirdPlace] as $last) {
            $this->assertNull($last->next());
        }
    }
}
