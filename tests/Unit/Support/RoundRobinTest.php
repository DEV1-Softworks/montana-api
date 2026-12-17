<?php

namespace Tests\Unit\Support;

use App\Enums\TournamentFormat;
use App\Support\RoundRobin;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class RoundRobinTest extends TestCase
{
    /**
     * @return array<string, array{0: int}>
     */
    public static function teamCounts(): array
    {
        $counts = [];

        foreach ([...range(2, 13), 20, 31] as $count) {
            $counts["{$count} teams"] = [$count];
        }

        return $counts;
    }

    /**
     * Teams with ids that aren't their positions.
     *
     * @return list<int>
     */
    private function teams(int $count): array
    {
        return array_map(fn (int $position): int => $position * 10, range(1, $count));
    }

    /**
     * How many matches each team has at home.
     *
     * @param  list<list<array{0: int, 1: int}>>  $rounds
     * @return array<int, int>
     */
    private function homeMatches(array $rounds): array
    {
        return array_count_values(array_column(array_merge(...$rounds), 0));
    }

    #[DataProvider('teamCounts')]
    public function test_over_one_leg_every_pair_of_teams_meets_once(int $count): void
    {
        $rounds = RoundRobin::rounds($this->teams($count), TournamentFormat::SingleRoundRobin);
        $pairs = array_map(function (array $pair): string {
            sort($pair);

            return implode('-', $pair);
        }, array_merge(...$rounds));

        $this->assertCount(0 === $count % 2 ? $count - 1 : $count, $rounds);
        $this->assertCount($count * ($count - 1) / 2, $pairs);
        $this->assertSame($pairs, array_unique($pairs));
    }

    #[DataProvider('teamCounts')]
    public function test_a_team_plays_at_most_once_a_round_and_never_itself(int $count): void
    {
        foreach (TournamentFormat::cases() as $format) {
            foreach (RoundRobin::rounds($this->teams($count), $format) as $round) {
                $playing = array_merge(...$round);

                $this->assertSame($playing, array_unique($playing));
                // Everyone plays, except the one who rests when they are odd.
                $this->assertCount($count - $count % 2, $playing);
            }
        }
    }

    #[DataProvider('teamCounts')]
    public function test_home_matches_are_shared_out_evenly(int $count): void
    {
        $teams = $this->teams($count);
        $single = $this->homeMatches(RoundRobin::rounds($teams, TournamentFormat::SingleRoundRobin));
        $double = $this->homeMatches(RoundRobin::rounds($teams, TournamentFormat::DoubleRoundRobin));

        foreach ($teams as $team) {
            $atHome = $single[$team] ?? 0;
            $away = $count - 1 - $atHome;

            $this->assertLessThanOrEqual(1, abs($atHome - $away));
            $this->assertSame($count - 1, $double[$team]);
        }
    }

    public function test_the_second_leg_is_the_first_with_home_and_away_swapped(): void
    {
        $first = RoundRobin::rounds([1, 2, 3, 4], TournamentFormat::SingleRoundRobin);
        $both = RoundRobin::rounds([1, 2, 3, 4], TournamentFormat::DoubleRoundRobin);

        $this->assertCount(6, $both);
        $this->assertSame($first, array_slice($both, 0, 3));
        $this->assertSame(
            array_map(fn (array $round): array => array_map('array_reverse', $round), $first),
            array_slice($both, 3),
        );
    }

    public function test_a_team_alone_has_nobody_to_play(): void
    {
        foreach (TournamentFormat::cases() as $format) {
            $this->assertSame([], RoundRobin::rounds([], $format));
            $this->assertSame([], RoundRobin::rounds([1], $format));
        }
    }
}
