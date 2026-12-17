<?php

namespace Tests\Unit\Support;

use App\Support\Playoffs;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class PlayoffsTest extends TestCase
{
    /**
     * @return array<string, array{0: int, 1: list<int>}>
     */
    public static function bracketProvider(): array
    {
        return [
            'a final' => [2, [1, 2]],
            'semifinals' => [4, [1, 4, 2, 3]],
            'quarterfinals' => [8, [1, 8, 4, 5, 2, 7, 3, 6]],
            'a round of 16' => [16, [1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]],
        ];
    }

    /**
     * @param  list<int>  $expected
     */
    #[DataProvider('bracketProvider')]
    public function test_the_best_team_plays_the_worst(int $teams, array $expected): void
    {
        $this->assertSame($expected, Playoffs::seeds($teams));
    }

    /**
     * When the better team always wins, every stage is again the best
     * against the worst of the ones left.
     */
    public function test_the_best_two_can_only_meet_in_the_final(): void
    {
        $left = Playoffs::seeds(16);

        while (count($left) > 1) {
            $pairs = array_chunk($left, 2);

            foreach ($pairs as $pair) {
                $this->assertSame(count($left) + 1, array_sum($pair));
            }

            $left = array_map(min(...), $pairs);
        }

        $this->assertSame([1], $left);
    }
}
