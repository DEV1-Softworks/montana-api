<?php

namespace App\Support;

use App\Enums\Stage;
use App\Models\Fixture;
use App\Models\Tournament;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * A tournament's playoffs: the teams play in pairs, and the winner of each
 * tie goes on. The best team plays the worst, and the pairs are laid out
 * so that the best two can only meet in the final.
 *
 * A tie is one match at the better team's home, or two: the first leg at
 * the worse team's, the second at the better one's, and whoever scores
 * more over both wins. The tournament says which, and whether the teams
 * that lose the semifinals play for third place.
 *
 * Everything here runs inside Tournament::whileLocked.
 */
class Playoffs
{
    /**
     * Makes the first stage, a week after the last regular match. The next
     * ones are made as their teams are known (see advance).
     *
     * @param  list<int>  $teams  from best to worst: 2, 4, 8 or 16 of them
     */
    public static function start(Tournament $tournament, array $teams): void
    {
        $stage = Stage::startingWith(count($teams));
        $round = (int) $tournament->fixtures()->max('round') + 1;
        $date = self::weekAfter((string) $tournament->fixtures()->max('match_date'));

        foreach (array_chunk(self::seeds(count($teams)), 2) as $index => [$better, $worse]) {
            self::setTie($tournament, $stage, $index + 1, new Collection, [$teams[$better - 1], $teams[$worse - 1]], $round, $date);
        }
    }

    /**
     * Brings each stage up to date with the ties of the one before:
     * matches whose two teams are known are made, or get their teams
     * changed, and ones whose teams aren't known any more go. Matches with
     * a result are never touched, because the ones they came from can't
     * change (see settledBy).
     */
    public static function advance(Tournament $tournament): void
    {
        $stages = $tournament->fixtures()->playoffs()->get()->groupBy(fn (Fixture $fixture): int => $fixture->stage->value)->sortKeys();
        $thirdPlace = $stages->pull(Stage::ThirdPlace->value) ?? new Collection;

        if ($stages->isEmpty()) {
            return;
        }

        $seedOf = self::seedsByTeam($stages->first());
        $ranked = fn (array $teams): array => collect($teams)->filter()->sortBy(fn (int $team): int => $seedOf[$team])->values()->all();

        foreach ($stages as $value => $matches) {
            $next = Stage::from($value)->next();

            if (null === $next) {
                continue;
            }

            $outcomes = $matches->groupBy('bracket_position')->map(fn (Collection $legs): ?array => self::outcome($legs));
            $following = $stages->get($next->value) ?? new Collection;
            $round = $matches->first()->round + 1;
            $date = self::weekAfter($matches->max('match_date')->toDateString());

            // Before the final, so it is listed first, and on its day.
            if (Stage::Final === $next && $tournament->playoff_third_place) {
                $losers = $ranked([$outcomes->get(1)['loser'] ?? null, $outcomes->get(2)['loser'] ?? null]);
                self::setTie($tournament, Stage::ThirdPlace, 1, $thirdPlace, $losers, $round, $date);
                $round++;
            }

            for ($position = 1; $position <= $next->teams() / 2; $position++) {
                $winners = $ranked([$outcomes->get($position * 2 - 1)['winner'] ?? null, $outcomes->get($position * 2)['winner'] ?? null]);
                self::setTie($tournament, $next, $position, $following->where('bracket_position', $position), $winners, $round, $date);
            }
        }
    }

    /**
     * The match with a result that this one's was needed for, if there is
     * one. Then its own can't change: that match was played by, or decided
     * with, what this one left. For a first leg it is the second; for the
     * match that decides a tie, any that its winner or loser went on to.
     */
    public static function settledBy(Fixture $fixture): ?Fixture
    {
        $played = Fixture::query()->where('tournament_id', $fixture->tournament_id)->withResult();

        if (1 === $fixture->leg) {
            return $played->where('stage', $fixture->stage)->where('bracket_position', $fixture->bracket_position)->where('leg', 2)->first();
        }

        $next = $fixture->stage->next();

        if (null === $next) {
            return null;
        }

        return $played
            ->where(fn ($query) => $query
                ->where(fn ($query) => $query->where('stage', $next)->where('bracket_position', intdiv($fixture->bracket_position + 1, 2)))
                ->when(Stage::Final === $next, fn ($query) => $query->orWhere('stage', Stage::ThirdPlace)))
            ->orderBy('stage')
            ->first();
    }

    /**
     * The first leg of the tie this match is the second leg of, or null
     * when it isn't one.
     */
    public static function firstLegOf(Fixture $fixture): ?Fixture
    {
        if (2 !== $fixture->leg) {
            return null;
        }

        return Fixture::query()
            ->where('tournament_id', $fixture->tournament_id)
            ->where('stage', $fixture->stage)
            ->where('bracket_position', $fixture->bracket_position)
            ->where('leg', 1)
            ->first();
    }

    /**
     * The order the teams are laid out in, by how good they are: every two
     * play each other, e.g. 1, 4, 2, 3 for four. Built by giving each team
     * of a bracket half the size its rival.
     *
     * @return list<int>
     */
    public static function seeds(int $teams): array
    {
        $order = [1];

        while (count($order) < $teams) {
            $size = count($order) * 2;
            $order = array_merge(...array_map(fn (int $seed): array => [$seed, $size + 1 - $seed], $order));
        }

        return $order;
    }

    /**
     * Who won a tie and who lost it, or null until every match of it has a
     * result. The team that scored more over its matches wins; when they
     * are level, the one that won the penalties of the last match; and
     * when there were none, because a team didn't show up to it, the one
     * that did.
     *
     * @param  Collection<int, Fixture>  $legs
     * @return array{winner: int, loser: int}|null
     */
    private static function outcome(Collection $legs): ?array
    {
        if ($legs->contains(fn (Fixture $leg): bool => null === $leg->home_score || null === $leg->away_score)) {
            return null;
        }

        /** @var Fixture $last */
        $last = $legs->sortBy('leg')->last();
        [$home, $away] = [$last->home_team_id, $last->away_team_id];
        $scored = [$home => 0, $away => 0];

        foreach ($legs as $leg) {
            $scored[$leg->home_team_id] += $leg->home_score;
            $scored[$leg->away_team_id] += $leg->away_score;
        }

        return match (
            [$scored[$home], $last->home_penalties, $away === $last->no_show_team_id]
            <=> [$scored[$away], $last->away_penalties, $home === $last->no_show_team_id]
        ) {
            1 => ['winner' => $home, 'loser' => $away],
            -1 => ['winner' => $away, 'loser' => $home],
            default => null,
        };
    }

    /**
     * Makes a tie's matches, or gives the ones it has their teams. Without
     * both teams it has none.
     *
     * @param  Collection<int, Fixture>  $existing  its matches so far
     * @param  list<int>  $teams  the better one first
     */
    private static function setTie(Tournament $tournament, Stage $stage, int $position, Collection $existing, array $teams, int $round, string $date): void
    {
        if (count($teams) < 2) {
            $existing->each->delete();

            return;
        }

        [$better, $worse] = $teams;
        $atBetter = ['home_team_id' => $better, 'away_team_id' => $worse];
        $legs = 1 === self::legsIn($tournament, $stage)
            ? [0 => $atBetter]
            : [1 => ['home_team_id' => $worse, 'away_team_id' => $better], 2 => $atBetter];

        foreach ($legs as $leg => $pair) {
            $match = $existing->firstWhere('leg', $leg);

            if (null !== $match) {
                $match->update($pair);

                continue;
            }

            $tournament->fixtures()->create([
                ...$pair,
                'round' => $round,
                'stage' => $stage,
                'bracket_position' => $position,
                'leg' => $leg,
                'match_date' => 2 === $leg ? self::weekAfter($date) : $date,
            ]);
        }
    }

    /** How many matches each tie of a stage is. */
    private static function legsIn(Tournament $tournament, Stage $stage): int
    {
        return match ($stage) {
            Stage::ThirdPlace => 1,
            Stage::Final => $tournament->playoff_final_legs,
            default => $tournament->playoff_legs,
        };
    }

    /**
     * How good each team is, read back from where it started: the better
     * team of each tie is at home in its only match, or its second.
     *
     * @param  Collection<int, Fixture>  $firstStage
     * @return array<int, int>
     */
    private static function seedsByTeam(Collection $firstStage): array
    {
        $teams = [];

        foreach ($firstStage->where('leg', '!=', 1)->sortBy('bracket_position') as $fixture) {
            array_push($teams, $fixture->home_team_id, $fixture->away_team_id);
        }

        return array_combine($teams, self::seeds(count($teams)));
    }

    private static function weekAfter(string $date): string
    {
        return Carbon::parse($date)->addWeek()->toDateString();
    }
}
