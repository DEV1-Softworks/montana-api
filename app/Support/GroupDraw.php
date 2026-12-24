<?php

namespace App\Support;

/**
 * Shares a tournament's teams out in its groups at random, as evenly as
 * they go: no group ends up with two more teams than another that the draw
 * could have filled.
 */
class GroupDraw
{
    /**
     * The group each team falls in. Each goes to the group with the fewest
     * teams by then, the first of them when several have as few.
     *
     * @param  list<int>  $teams  the ones to place
     * @param  array<int, int>  $sizes  how many teams each group has already, by its number
     * @return array<int, int> the group's number, by team
     */
    public static function deal(array $teams, array $sizes): array
    {
        $groups = [];
        shuffle($teams);

        foreach ($teams as $team) {
            $group = array_search(min($sizes), $sizes, true);
            $groups[$team] = $group;
            $sizes[$group]++;
        }

        return $groups;
    }
}
