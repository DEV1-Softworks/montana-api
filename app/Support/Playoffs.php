<?php

namespace App\Support;

use App\Enums\Stage;
use App\Models\Fixture;
use App\Models\Tournament;
use Illuminate\Support\Carbon;

/**
 * A tournament's playoffs: one match per pair, and the winner goes on. The
 * best team plays the worst, and the pairs are laid out so that the best
 * two can only meet in the final. The better team always plays at home.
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
            $tournament->fixtures()->create([
                'round' => $round,
                'stage' => $stage,
                'bracket_position' => $index + 1,
                'home_team_id' => $teams[$better - 1],
                'away_team_id' => $teams[$worse - 1],
                'match_date' => $date,
            ]);
        }
    }

    /**
     * Brings each stage up to date with the winners of the one before:
     * matches whose two teams are known are made, or get their teams
     * changed, and ones whose teams aren't known any more go. Matches with
     * a result are never touched, because the ones they came from can't
     * change (see isSettled).
     */
    public static function advance(Tournament $tournament): void
    {
        $stages = $tournament->fixtures()->playoffs()->get()->groupBy(fn (Fixture $fixture): int => $fixture->stage->value)->sortKeys();

        if ($stages->isEmpty()) {
            return;
        }

        $seedOf = self::seedsByTeam($stages->first()->sortBy('bracket_position')->values()->all());

        foreach ($stages as $value => $matches) {
            $next = Stage::from($value)->next();

            if (null === $next) {
                continue;
            }

            $winners = $matches->mapWithKeys(fn (Fixture $fixture): array => [$fixture->bracket_position => $fixture->winnerId()]);

            for ($position = 1; $position <= $next->teams() / 2; $position++) {
                $existing = $stages->get($next->value)?->firstWhere('bracket_position', $position);
                $teams = array_filter([$winners->get($position * 2 - 1), $winners->get($position * 2)]);

                if (count($teams) < 2) {
                    $existing?->delete();

                    continue;
                }

                usort($teams, fn (int $a, int $b): int => $seedOf[$a] <=> $seedOf[$b]);
                $pair = ['home_team_id' => $teams[0], 'away_team_id' => $teams[1]];

                if (null !== $existing) {
                    $existing->update($pair);
                } else {
                    $tournament->fixtures()->create([
                        ...$pair,
                        'round' => $matches->first()->round + 1,
                        'stage' => $next,
                        'bracket_position' => $position,
                        'match_date' => self::weekAfter($matches->max('match_date')->toDateString()),
                    ]);
                }
            }
        }
    }

    /**
     * Whether the match its winner went on to has a result. Then its own
     * can't change: the next one was played by whoever won it.
     */
    public static function isSettled(Fixture $fixture): bool
    {
        $next = $fixture->stage->next();

        return null !== $next && Fixture::query()
            ->where('tournament_id', $fixture->tournament_id)
            ->where('stage', $next)
            ->where('bracket_position', intdiv($fixture->bracket_position + 1, 2))
            ->withResult()
            ->exists();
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
     * How good each team is, read back from where it started.
     *
     * @param  list<Fixture>  $firstStage  in order
     * @return array<int, int>
     */
    private static function seedsByTeam(array $firstStage): array
    {
        $teams = [];

        foreach ($firstStage as $fixture) {
            array_push($teams, $fixture->home_team_id, $fixture->away_team_id);
        }

        return array_combine($teams, self::seeds(count($teams)));
    }

    private static function weekAfter(string $date): string
    {
        return Carbon::parse($date)->addWeek()->toDateString();
    }
}
