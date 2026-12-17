<?php

namespace App\Support;

use App\Enums\TournamentFormat;

/**
 * Who plays whom in each round when every team plays every other.
 *
 * In each round a team plays at most once. With an odd number of teams, one
 * rests in each round, a different one every time. Home matches are shared
 * out evenly: no team has more than one extra, and over two legs all have
 * the same.
 */
class RoundRobin
{
    /**
     * The rounds in order, each a list of [home, away] pairs.
     *
     * @param  list<int>  $teams
     * @return list<list<array{0: int, 1: int}>>
     */
    public static function rounds(array $teams, TournamentFormat $format): array
    {
        $firstLeg = self::leg($teams);

        if (TournamentFormat::SingleRoundRobin === $format) {
            return $firstLeg;
        }

        // The second leg repeats the first with home and away swapped.
        $secondLeg = array_map(
            fn (array $round): array => array_map(fn (array $pair): array => [$pair[1], $pair[0]], $round),
            $firstLeg,
        );

        return [...$firstLeg, ...$secondLeg];
    }

    /**
     * The circle method: the teams sit in a circle, and in round r the ones
     * at the same distance on either side of seat r play each other. The
     * team in seat r plays the one left out of the circle or, when the
     * number of teams is odd and nobody is left out, rests.
     *
     * @param  list<int>  $teams
     * @return list<list<array{0: int, 1: int}>>
     */
    private static function leg(array $teams): array
    {
        if (count($teams) < 2) {
            return [];
        }

        $leftOut = 0 === count($teams) % 2 ? array_pop($teams) : null;
        $seats = count($teams);
        $rounds = [];

        for ($round = 0; $round < $seats; $round++) {
            $pairs = [];

            if (null !== $leftOut) {
                $pairs[] = 0 === $round % 2 ? [$teams[$round], $leftOut] : [$leftOut, $teams[$round]];
            }

            for ($distance = 1; $distance <= intdiv($seats - 1, 2); $distance++) {
                $after = $teams[($round + $distance) % $seats];
                $before = $teams[($round - $distance + $seats) % $seats];

                // Taking turns by distance is what evens out the home matches.
                $pairs[] = 1 === $distance % 2 ? [$after, $before] : [$before, $after];
            }

            $rounds[] = $pairs;
        }

        return $rounds;
    }
}
