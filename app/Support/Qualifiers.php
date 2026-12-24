<?php

namespace App\Support;

/**
 * Which teams of a tournament go on to its playoffs, from its table.
 *
 * With one group they are the first of it. With several, the first of
 * every group go before the seconds, those before the thirds, and so on.
 * Teams that finished in the same place of different groups go by what
 * they got per match played, since groups may not have as many teams:
 * points, then score difference, then what they scored. So when not every
 * team of a place fits, the best of them go on.
 *
 * Nothing tells apart the teams still level, in a group or across them:
 * their order, and so which of them go on, is drawn.
 *
 * @phpstan-type Row array{team: array{id: int}, group_number: int|null, position: int, played: int, points: int, score_difference: int, score_for: int}
 */
class Qualifiers
{
    /**
     * The teams that go on, from best to worst, as the playoffs pair them:
     * the first plays the last. Fewer than asked for when there aren't as
     * many.
     *
     * With groups, a team is kept from starting against one of its own
     * group whenever swapping it with another that finished in its place
     * allows it.
     *
     * @param  list<Row>  $rows  the table, each group's rows in order
     * @return list<int>
     */
    public static function order(array $rows, int $size): array
    {
        $places = [];

        foreach (collect($rows)->groupBy(fn (array $row): int => $row['group_number'] ?? 0) as $group) {
            $ordered = $group->groupBy('position')->sortKeys()->flatMap(fn ($level) => $level->shuffle())->values();

            foreach ($ordered as $place => $row) {
                $places[] = [...$row, 'place' => $place];
            }
        }

        // Shuffled first: the sort keeps that order for the ones level.
        shuffle($places);
        usort($places, fn (array $a, array $b): int => [$a['place'], ...self::perMatch($b, $a)] <=> [$b['place'], ...self::perMatch($a, $b)]);

        $teams = array_slice($places, 0, $size);

        if (null !== ($teams[0]['group_number'] ?? null)) {
            $teams = self::spread($teams);
        }

        return array_map(fn (array $row): int => $row['team']['id'], $teams);
    }

    /**
     * A team's numbers per match, set over a common number of matches with
     * a rival's so that both compare as whole numbers.
     *
     * @param  Row  $row
     * @param  Row  $rival
     * @return list<int>
     */
    private static function perMatch(array $row, array $rival): array
    {
        $over = max($rival['played'], 1);

        return [$row['points'] * $over, $row['score_difference'] * $over, $row['score_for'] * $over];
    }

    /**
     * Moves teams of the worse half so that, where it can be helped, none
     * starts against a team of its group. The first plays the last, the
     * second the one before it, and so on. A team only swaps with another
     * that finished in its place.
     *
     * @param  list<Row&array{place: int}>  $teams
     * @return list<Row&array{place: int}>
     */
    private static function spread(array $teams): array
    {
        $count = count($teams);
        $half = intdiv($count, 2);
        // By reference: the teams change places as it goes.
        $sameGroup = function (int $one, int $other) use (&$teams): bool {
            return $teams[$one]['group_number'] === $teams[$other]['group_number'];
        };

        for ($better = 0; $better < $half; $better++) {
            $worse = $count - 1 - $better;

            if (! $sameGroup($better, $worse)) {
                continue;
            }

            // The nearest first, so the order changes as little as it can.
            $others = array_filter(range($half, $count - 1), fn (int $other): bool => $other !== $worse);
            usort($others, fn (int $a, int $b): int => abs($a - $worse) <=> abs($b - $worse));

            foreach ($others as $other) {
                $itsRival = $count - 1 - $other;

                if ($teams[$other]['place'] === $teams[$worse]['place'] && ! $sameGroup($better, $other) && ! $sameGroup($itsRival, $worse)) {
                    [$teams[$worse], $teams[$other]] = [$teams[$other], $teams[$worse]];

                    break;
                }
            }
        }

        return $teams;
    }
}
