<?php

namespace App\Support;

/**
 * A tournament's table, from its matches.
 *
 * Teams go by points, then goal difference, then goals scored. Teams level
 * on all three go by the same measures in the matches between them alone.
 * Any still level share their position, and are listed as they were given.
 *
 * @phpstan-type Result array{home: int, away: int, home_score: int, away_score: int}
 * @phpstan-type Row array{played: int, won: int, drawn: int, lost: int, goals_for: int, goals_against: int, goal_difference: int, points: int}
 */
class Standings
{
    public const POINTS_FOR_WIN = 3;

    public const POINTS_FOR_DRAW = 1;

    private const EMPTY_ROW = [
        'played' => 0,
        'won' => 0,
        'drawn' => 0,
        'lost' => 0,
        'goals_for' => 0,
        'goals_against' => 0,
        'goal_difference' => 0,
        'points' => 0,
    ];

    /**
     * Every team in order, with its position and its numbers.
     *
     * @param  list<int>  $teams
     * @param  list<Result>  $results  only of matches that have one
     * @return list<array{position: int, team_id: int}&Row>
     */
    public static function table(array $teams, array $results): array
    {
        $rows = self::rows($teams, $results);
        $table = [];

        foreach (self::ranked($teams, $results) as $level) {
            $position = count($table) + 1;

            foreach ($level as $team) {
                $table[] = ['position' => $position, 'team_id' => $team, ...$rows[$team]];
            }
        }

        return $table;
    }

    /**
     * The teams from first to last, in groups: the ones in a group can't be
     * told apart.
     *
     * @param  list<int>  $teams
     * @param  list<Result>  $results  all of them between these teams
     * @return list<list<int>>
     */
    private static function ranked(array $teams, array $results): array
    {
        $groups = [];

        foreach (self::rows($teams, $results) as $team => $row) {
            // Padded, so the keys sort as the numbers do. Goal difference
            // can be negative: it is moved up to start from zero.
            $key = sprintf('%09d %09d %09d', $row['points'], $row['goal_difference'] + 100_000_000, $row['goals_for']);
            $groups[$key][] = $team;
        }

        krsort($groups, SORT_STRING);

        $ranked = [];

        foreach ($groups as $group) {
            // One group with every team: the matches between them are these
            // same ones, so there is nothing left to tell them apart by.
            $ranked = 1 === count($group) || 1 === count($groups)
                ? [...$ranked, $group]
                : [...$ranked, ...self::ranked($group, self::between($group, $results))];
        }

        return $ranked;
    }

    /**
     * @param  list<int>  $teams
     * @param  list<Result>  $results
     * @return list<Result>
     */
    private static function between(array $teams, array $results): array
    {
        return array_values(array_filter(
            $results,
            fn (array $result): bool => in_array($result['home'], $teams, true) && in_array($result['away'], $teams, true),
        ));
    }

    /**
     * @param  list<int>  $teams
     * @param  list<Result>  $results
     * @return array<int, Row>
     */
    private static function rows(array $teams, array $results): array
    {
        $rows = array_fill_keys($teams, self::EMPTY_ROW);

        foreach ($results as $result) {
            self::count($rows[$result['home']], $result['home_score'], $result['away_score']);
            self::count($rows[$result['away']], $result['away_score'], $result['home_score']);
        }

        return $rows;
    }

    /**
     * Adds a match to a team's numbers.
     *
     * @param  Row  $row
     */
    private static function count(array &$row, int $scored, int $conceded): void
    {
        $row['played']++;
        $row['goals_for'] += $scored;
        $row['goals_against'] += $conceded;
        $row['goal_difference'] += $scored - $conceded;

        if ($scored > $conceded) {
            $row['won']++;
            $row['points'] += self::POINTS_FOR_WIN;
        } elseif ($scored === $conceded) {
            $row['drawn']++;
            $row['points'] += self::POINTS_FOR_DRAW;
        } else {
            $row['lost']++;
        }
    }
}
