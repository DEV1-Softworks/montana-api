<?php

namespace App\Support;

use App\Models\Fixture;
use App\Models\FixturePlayer;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/**
 * What players did in their matches, as the API sends it: who scored and
 * who was shown a card. Nobody has to note it, so it only tells of the
 * matches where someone did.
 */
class PlayerStats
{
    /**
     * A match's two teams, the home one first, each with its players in
     * alphabetical order and what was noted of them. With the rosters,
     * every player a team has now is listed, to pick from; without them,
     * only the ones with something to their name. Each says whether they
     * had to miss the match (see Suspensions), which shows when someone
     * who was suspended is noted as playing.
     *
     * @return array{fixture_id: int, teams: list<array{id: int, team_name: string, players: list<array<string, mixed>>}>}
     */
    public static function ofMatch(Fixture $fixture, bool $withRosters): array
    {
        $noted = $fixture->players()->with('user.profile')->get()->groupBy('team_id');
        $missed = Suspensions::of($fixture->tournament)->missedIn($fixture->id);

        $teams = array_map(function (Team $team) use ($noted, $missed, $withRosters): array {
            $players = collect($noted->get($team->id))->map(fn (FixturePlayer $player): array => [
                ...$player->user->toPublicArray(),
                'scores' => $player->scores,
                'yellow_cards' => $player->yellow_cards,
                'red_card' => $player->red_card,
            ]);

            if ($withRosters) {
                $rest = $team->members()
                    ->whereHas('user')
                    ->whereNotIn('user_id', $players->pluck('id'))
                    ->with('user.profile')
                    ->get()
                    ->map(fn (TeamMember $member): array => [
                        ...$member->user->toPublicArray(),
                        'scores' => 0,
                        'yellow_cards' => 0,
                        'red_card' => false,
                    ]);
                $players = $players->concat($rest);
            }

            $suspended = $missed[$team->id] ?? [];

            return [
                'id' => $team->id,
                'team_name' => $team->team_name,
                'players' => $players
                    ->map(fn (array $player): array => [...$player, 'suspended' => in_array($player['id'], $suspended, true)])
                    ->sortBy(self::byName(...))
                    ->values()
                    ->all(),
            ];
        }, [$fixture->homeTeam, $fixture->awayTeam]);

        return ['fixture_id' => $fixture->id, 'teams' => $teams];
    }

    /**
     * A tournament's players over all its matches, the playoffs too: the
     * ones who scored, the most first, and the ones shown a card, by red
     * ones and then by yellow ones. Players level on what a list counts
     * share a position in the first, and both go by name. A player counts
     * apart for each team they played on. With them, the players who miss
     * their team's next match for their cards (see Suspensions).
     *
     * @return array{scorers: list<array<string, mixed>>, cards: list<array<string, mixed>>, suspended: list<array<string, mixed>>}
     */
    public static function ofTournament(Tournament $tournament): array
    {
        $totals = FixturePlayer::query()
            ->whereIn('fixture_id', $tournament->fixtures()->select('id'))
            ->selectRaw('team_id, user_id, sum(scores) as scores, sum(yellow_cards) as yellow_cards, sum(red_card) as red_cards')
            ->groupBy('team_id', 'user_id')
            ->toBase()
            ->get();

        $users = User::with('profile')->findMany($totals->pluck('user_id')->unique())->keyBy('id');
        $teams = Team::withTrashed()->findMany($totals->pluck('team_id')->unique(), ['id', 'team_name'])->keyBy('id');

        $rows = $totals->map(fn (object $total): array => [
            'player' => $users[$total->user_id]->toPublicArray(),
            'team' => $teams[$total->team_id]->only(['id', 'team_name']),
            'scores' => (int) $total->scores,
            'yellow_cards' => (int) $total->yellow_cards,
            'red_cards' => (int) $total->red_cards,
        ])->sortBy(fn (array $row): string => self::byName($row['player']))->values();

        $scorers = $rows->where('scores', '>', 0)->sortByDesc('scores')->values();
        $cards = $rows
            ->filter(fn (array $row): bool => $row['yellow_cards'] + $row['red_cards'] > 0)
            ->sortBy([['red_cards', 'desc'], ['yellow_cards', 'desc']])
            ->values();

        return [
            'scorers' => self::ranked($scorers)->all(),
            'cards' => $cards->map(fn (array $row): array => collect($row)->except('scores')->all())->all(),
            'suspended' => Suspensions::of($tournament)->pending(),
        ];
    }

    /**
     * Gives each scorer a position; the ones with as many share it, and
     * the next one comes as many places later.
     *
     * @param  Collection<int, array<string, mixed>>  $scorers  the most first
     * @return Collection<int, array<string, mixed>>
     */
    private static function ranked(Collection $scorers): Collection
    {
        $position = 0;
        $last = null;

        return $scorers->map(function (array $row, int $index) use (&$position, &$last): array {
            if ($row['scores'] !== $last) {
                [$position, $last] = [$index + 1, $row['scores']];
            }

            return ['position' => $position, ...collect($row)->only(['player', 'team', 'scores'])->all()];
        });
    }

    /**
     * What a player is listed by: the name on their profile, or their
     * account's, whatever its accents and capitals.
     *
     * @param  array{name: string, first_name: ?string, last_name: ?string}  $player
     */
    public static function byName(array $player): string
    {
        $fullName = trim($player['first_name'].' '.$player['last_name']);

        return Str::lower(Str::ascii('' !== $fullName ? $fullName : $player['name']));
    }
}
