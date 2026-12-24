<?php

namespace Tests\Unit\Support;

use App\Support\GroupDraw;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

class GroupDrawTest extends TestCase
{
    /**
     * @param  list<int>  $sizes
     */
    #[DataProvider('evenProvider')]
    public function test_teams_are_shared_out_as_evenly_as_they_go(int $teams, int $groups, array $sizes): void
    {
        $drawn = GroupDraw::deal(range(1, $teams), array_fill(1, $groups, 0));

        $this->assertSame(range(1, $teams), collect($drawn)->keys()->sort()->values()->all());
        $this->assertSame($sizes, array_values(collect($drawn)->countBy()->sortKeys()->all()));
    }

    /**
     * @return array<string, array{0: int, 1: int, 2: list<int>}>
     */
    public static function evenProvider(): array
    {
        return [
            'as many in each' => [8, 2, [4, 4]],
            'one more in the first ones' => [11, 4, [3, 3, 3, 2]],
            'one team each' => [3, 3, [1, 1, 1]],
            'eight groups' => [16, 8, [2, 2, 2, 2, 2, 2, 2, 2]],
        ];
    }

    public function test_the_groups_that_have_fewer_teams_are_filled_first(): void
    {
        $drawn = GroupDraw::deal([10, 11, 12, 13], [1 => 4, 2 => 1, 3 => 2]);

        // Two to the second, which then has as many as the third, one to
        // the second again and the last to the third: nobody to the first.
        $this->assertSame([2 => 3, 3 => 1], collect($drawn)->countBy()->sortKeys()->all());
    }

    public function test_fewer_teams_than_groups_leave_the_last_ones_empty(): void
    {
        $this->assertSame([1, 2], array_values(collect(GroupDraw::deal([7, 8], [1 => 0, 2 => 0, 3 => 0]))->sort()->values()->all()));
    }

    public function test_nobody_to_place_places_nobody(): void
    {
        $this->assertSame([], GroupDraw::deal([], [1 => 0, 2 => 0]));
    }

    public function test_which_team_goes_where_is_drawn(): void
    {
        $draws = [];

        for ($draw = 0; $draw < 20; $draw++) {
            $draws[] = json_encode(GroupDraw::deal(range(1, 8), [1 => 0, 2 => 0]));
        }

        $this->assertGreaterThan(1, count(array_unique($draws)));
    }
}
