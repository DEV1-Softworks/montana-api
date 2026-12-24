<?php

namespace Tests\Unit\Support;

use App\Support\Qualifiers;
use PHPUnit\Framework\TestCase;

class QualifiersTest extends TestCase
{
    /**
     * A table's row. Teams are known here by a number that says their
     * group and where they finished: 12 is the second of group 1.
     *
     * @return array<string, mixed>
     */
    private static function row(int $team, ?int $group, int $position, int $points, int $difference = 0, int $scored = 0, int $played = 3): array
    {
        return [
            'team' => ['id' => $team],
            'group_number' => $group,
            'position' => $position,
            'played' => $played,
            'points' => $points,
            'score_difference' => $difference,
            'score_for' => $scored,
        ];
    }

    public function test_with_one_group_the_first_teams_go_on_in_their_order(): void
    {
        $rows = [self::row(5, null, 1, 9), self::row(3, null, 2, 6), self::row(8, null, 3, 3), self::row(1, null, 4, 0)];

        $this->assertSame([5, 3], Qualifiers::order($rows, 2));
        $this->assertSame([5, 3, 8, 1], Qualifiers::order($rows, 4));
    }

    public function test_fewer_teams_than_asked_for_all_go_on(): void
    {
        $this->assertSame([5, 3], Qualifiers::order([self::row(5, null, 1, 9), self::row(3, null, 2, 6)], 4));
        $this->assertSame([], Qualifiers::order([], 4));
    }

    public function test_teams_that_share_a_position_are_drawn(): void
    {
        $rows = [self::row(1, null, 1, 9), self::row(2, null, 2, 4), self::row(3, null, 2, 4), self::row(4, null, 4, 0)];
        $seconds = [];

        for ($draw = 0; $draw < 40; $draw++) {
            $order = Qualifiers::order($rows, 2);
            $this->assertSame(1, $order[0]);
            $seconds[$order[1]] = true;
        }

        // Either may go on, and never the one below them.
        $this->assertEqualsCanonicalizing([2, 3], array_keys($seconds));
    }

    public function test_the_firsts_of_every_group_go_before_the_seconds(): void
    {
        $rows = [
            // Group 1's second did better than group 2's first.
            self::row(11, 1, 1, 9), self::row(12, 1, 2, 7), self::row(13, 1, 3, 1),
            self::row(21, 2, 1, 5), self::row(22, 2, 2, 4), self::row(23, 2, 3, 3),
        ];

        $this->assertSame([11, 21], Qualifiers::order($rows, 2));
        $this->assertSame([11, 21, 12, 22], Qualifiers::order($rows, 4));
    }

    public function test_the_same_place_of_different_groups_goes_by_points_then_difference_then_scored(): void
    {
        $by = fn (array $first, array $second): array => Qualifiers::order([
            self::row(11, 1, 1, ...$first), self::row(21, 2, 1, ...$second),
        ], 2);

        $this->assertSame([21, 11], $by([6], [7]));
        $this->assertSame([21, 11], $by([7, 2], [7, 3]));
        $this->assertSame([21, 11], $by([7, 3, 4], [7, 3, 5]));
        $this->assertSame([11, 21], $by([7, 3, 5], [7, 3, 4]));
    }

    public function test_groups_of_different_sizes_compare_by_what_they_got_per_match(): void
    {
        $rows = [
            // Six points in two matches beat seven in three.
            self::row(11, 1, 1, 7, 5, 9, played: 3),
            self::row(21, 2, 1, 6, 4, 6, played: 2),
            // As many per match: the difference per match decides.
            self::row(12, 1, 2, 3, 3, 3, played: 3),
            self::row(22, 2, 2, 2, 3, 2, played: 2),
        ];

        $this->assertSame([21, 11, 22, 12], Qualifiers::order($rows, 4));
    }

    public function test_the_best_of_a_place_go_on_when_not_all_fit(): void
    {
        $rows = [
            self::row(11, 1, 1, 9), self::row(12, 1, 2, 4),
            self::row(21, 2, 1, 8), self::row(22, 2, 2, 6),
            self::row(31, 3, 1, 7), self::row(32, 3, 2, 5),
        ];

        // The three firsts and the best second.
        $this->assertEqualsCanonicalizing([11, 21, 31, 22], Qualifiers::order($rows, 4));
    }

    public function test_teams_level_across_groups_are_drawn(): void
    {
        $rows = [self::row(11, 1, 1, 9, 5, 7), self::row(21, 2, 1, 9, 5, 7), self::row(31, 3, 1, 3)];
        $firsts = [];

        for ($draw = 0; $draw < 40; $draw++) {
            $order = Qualifiers::order($rows, 3);
            $this->assertSame(31, $order[2]);
            $firsts[$order[0]] = true;
        }

        $this->assertEqualsCanonicalizing([11, 21], array_keys($firsts));
    }

    public function test_nobody_starts_against_a_team_of_its_group_when_it_can_be_helped(): void
    {
        // By the numbers alone the best first (11) would meet the worst
        // second, its own group's (12). The seconds swap.
        $rows = [
            self::row(11, 1, 1, 9), self::row(12, 1, 2, 3),
            self::row(21, 2, 1, 7), self::row(22, 2, 2, 6),
        ];

        // The first plays the last, and the second the third.
        $this->assertSame([11, 21, 12, 22], Qualifiers::order($rows, 4));
    }

    public function test_four_groups_cross_over(): void
    {
        $rows = [];

        foreach ([1 => 12, 2 => 11, 3 => 10, 4 => 9] as $group => $points) {
            $rows[] = self::row($group * 10 + 1, $group, 1, $points);
            // The better the first, the worse its group's second.
            $rows[] = self::row($group * 10 + 2, $group, 2, 9 - $points + 3);
        }

        $order = Qualifiers::order($rows, 8);

        $this->assertSame([11, 21, 31, 41], array_slice($order, 0, 4));

        foreach (range(0, 3) as $better) {
            $this->assertNotSame(intdiv($order[$better], 10), intdiv($order[7 - $better], 10), 'Two of a group start against each other.');
        }
    }

    public function test_two_of_a_group_meet_when_nothing_else_fits(): void
    {
        // One group sends both finalists' rivals: with two teams of a
        // group and one place between them there is nobody to swap with.
        $rows = [self::row(11, 1, 1, 9), self::row(12, 1, 2, 3)];

        $this->assertSame([11, 12], Qualifiers::order($rows, 2));
    }

    public function test_a_team_only_swaps_with_another_of_its_place(): void
    {
        // Three firsts and a best second from the best first's group: no
        // other second to swap with, and a first is not moved down.
        $rows = [
            self::row(11, 1, 1, 9), self::row(12, 1, 2, 6),
            self::row(21, 2, 1, 8), self::row(22, 2, 2, 2),
            self::row(31, 3, 1, 7), self::row(32, 3, 2, 1),
        ];

        $this->assertSame([11, 21, 31, 12], Qualifiers::order($rows, 4));
    }

    public function test_one_group_is_never_rearranged(): void
    {
        $rows = [self::row(1, null, 1, 9), self::row(2, null, 2, 6), self::row(3, null, 3, 3), self::row(4, null, 4, 0)];

        for ($draw = 0; $draw < 10; $draw++) {
            $this->assertSame([1, 2, 3, 4], Qualifiers::order($rows, 4));
        }
    }
}
