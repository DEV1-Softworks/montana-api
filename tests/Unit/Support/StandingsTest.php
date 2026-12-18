<?php

namespace Tests\Unit\Support;

use App\Enums\Sport;
use App\Support\Standings;
use PHPUnit\Framework\TestCase;

class StandingsTest extends TestCase
{
    /**
     * A table from results written as [home, away, home score, away score].
     *
     * @param  list<int>  $teams
     * @param  list<array{0: int, 1: int, 2: int, 3: int}>  $results
     * @return list<array<string, int>>
     */
    private function table(array $teams, array $results): array
    {
        return Standings::table($teams, array_map(
            fn (array $result): array => array_combine(['home', 'away', 'home_score', 'away_score'], $result),
            $results,
        ));
    }

    /**
     * The position of each team, from first to last.
     *
     * @param  list<int>  $teams
     * @param  list<array{0: int, 1: int, 2: int, 3: int}>  $results
     * @return list<array{0: int, 1: int}> as [position, team]
     */
    private function order(array $teams, array $results): array
    {
        return array_map(fn (array $row): array => [$row['position'], $row['team_id']], $this->table($teams, $results));
    }

    public function test_it_counts_each_teams_matches_goals_and_points(): void
    {
        $this->assertSame([
            ['position' => 1, 'team_id' => 2, 'played' => 2, 'won' => 1, 'drawn' => 1, 'lost' => 0, 'score_for' => 4, 'score_against' => 2, 'score_difference' => 2, 'points' => 4],
            ['position' => 2, 'team_id' => 3, 'played' => 1, 'won' => 0, 'drawn' => 1, 'lost' => 0, 'score_for' => 1, 'score_against' => 1, 'score_difference' => 0, 'points' => 1],
            ['position' => 3, 'team_id' => 1, 'played' => 1, 'won' => 0, 'drawn' => 0, 'lost' => 1, 'score_for' => 1, 'score_against' => 3, 'score_difference' => -2, 'points' => 0],
        ], $this->table([1, 2, 3], [[1, 2, 1, 3], [2, 3, 1, 1]]));
    }

    public function test_before_any_result_all_teams_are_level(): void
    {
        $this->assertSame([[1, 3], [1, 1], [1, 2]], $this->order([3, 1, 2], []));
        $this->assertSame([], $this->table([], []));
    }

    public function test_points_come_before_score_difference(): void
    {
        // 1 wins twice by one; 2 wins once by nine.
        $this->assertSame(
            [[1, 1], [2, 2], [3, 4], [4, 3]],
            $this->order([1, 2, 3, 4], [[1, 3, 1, 0], [1, 4, 1, 0], [2, 3, 9, 0]]),
        );
    }

    public function test_score_difference_comes_before_the_score_for(): void
    {
        $this->assertSame([[1, 2], [2, 1]], array_slice($this->order([1, 2, 3, 4], [[1, 3, 5, 4], [2, 4, 2, 0]]), 0, 2));
    }

    public function test_the_score_for_comes_before_the_match_between_the_teams(): void
    {
        // 1 beat 2, and both have three points and no goal difference; 2 scored more.
        $results = [[1, 2, 1, 0], [3, 1, 1, 0], [2, 4, 5, 4]];

        $this->assertSame([[2, 2], [3, 1]], array_slice($this->order([1, 2, 3, 4], $results), 1, 2));
    }

    public function test_teams_level_on_everything_go_by_the_match_between_them(): void
    {
        // 1 and 2: three points, 2-2 in goals. 2 beat 1.
        $results = [[1, 2, 0, 1], [1, 3, 2, 1], [3, 2, 2, 1]];
        $table = $this->order([1, 2, 3], $results);

        // 3 also has three points, but scored three.
        $this->assertSame([[1, 3], [2, 2], [3, 1]], $table);
    }

    public function test_over_two_legs_both_matches_between_them_count(): void
    {
        // 1 and 2 each won one of their two matches, but 2 by more. Against
        // 3 they did as well as each other overall.
        $results = [[1, 2, 0, 2], [2, 1, 0, 1], [1, 3, 2, 0], [3, 1, 0, 2], [2, 3, 2, 1], [3, 2, 0, 1]];

        $this->assertSame([[1, 2], [2, 1], [3, 3]], $this->order([1, 2, 3], $results));
    }

    public function test_three_level_teams_go_by_the_matches_among_them(): void
    {
        // 1, 2 and 3 each won one of the matches among them, by different
        // scores, and end with the same points and goals.
        $results = [[1, 2, 0, 3], [1, 3, 3, 1], [2, 3, 0, 2], [1, 4, 0, 2], [2, 4, 0, 4], [3, 4, 0, 3]];

        $this->assertSame([[1, 4], [2, 2], [3, 3], [4, 1]], $this->order([1, 2, 3, 4], $results));
    }

    public function test_two_still_level_after_that_go_by_their_own_match(): void
    {
        // Among 1, 2 and 3, only 3 stands apart. Then 2 goes first: it beat 1.
        $results = [[1, 2, 1, 2], [1, 3, 1, 0], [2, 3, 0, 1], [1, 4, 2, 1], [2, 4, 2, 1], [3, 4, 3, 2]];

        $this->assertSame([[1, 2], [2, 1], [3, 3], [4, 4]], $this->order([1, 2, 3, 4], $results));
    }

    public function test_teams_nothing_tells_apart_share_their_position(): void
    {
        // 1 and 2 drew with each other and each beat 3 by the same score.
        $results = [[1, 2, 1, 1], [1, 3, 2, 0], [2, 3, 2, 0]];

        $this->assertSame([[1, 1], [1, 2], [3, 3]], $this->order([1, 2, 3], $results));
        // Listed as they were given.
        $this->assertSame([[1, 2], [1, 1], [3, 3]], $this->order([2, 1, 3], $results));
    }

    public function test_a_ring_of_wins_leaves_them_level(): void
    {
        $this->assertSame([[1, 1], [1, 2], [1, 3]], $this->order([1, 2, 3], [[1, 2, 1, 0], [2, 3, 1, 0], [3, 1, 1, 0]]));
    }

    public function test_a_win_is_worth_what_the_sport_says(): void
    {
        $results = [
            ['home' => 1, 'away' => 2, 'home_score' => 21, 'away_score' => 14],
            ['home' => 2, 'away' => 3, 'home_score' => 7, 'away_score' => 7],
        ];
        $points = fn (Sport ...$sport): array => array_column(Standings::table([1, 2, 3], $results, ...$sport), 'points', 'team_id');

        $this->assertSame([1 => 3, 3 => 1, 2 => 1], $points());
        $this->assertSame([1 => 3, 3 => 1, 2 => 1], $points(Sport::Soccer));
        $this->assertSame([1 => 2, 3 => 1, 2 => 1], $points(Sport::AmericanFootball));
    }

    /**
     * In American football a draw is half a win: two of them are worth one.
     */
    public function test_two_draws_match_a_win_in_american_football(): void
    {
        $results = [
            ['home' => 1, 'away' => 3, 'home_score' => 10, 'away_score' => 7],
            ['home' => 1, 'away' => 4, 'home_score' => 0, 'away_score' => 3],
            ['home' => 2, 'away' => 3, 'home_score' => 7, 'away_score' => 7],
            ['home' => 2, 'away' => 4, 'home_score' => 3, 'away_score' => 3],
        ];
        $points = fn (Sport $sport): array => array_column(Standings::table([1, 2, 3, 4], $results, $sport), 'points', 'team_id');

        $this->assertSame([3, 2], [$points(Sport::Soccer)[1], $points(Sport::Soccer)[2]]);
        $this->assertSame([2, 2], [$points(Sport::AmericanFootball)[1], $points(Sport::AmericanFootball)[2]]);
    }
}
