<?php

namespace App\Support;

use App\Enums\Stage;
use App\Models\FixturePlayer;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;

/**
 * The players who have to miss a match of a tournament because of their
 * cards, in the sports that have them. Worked out each time from the cards
 * someone noted: nobody has to note them, so it only knows of those.
 *
 * - A player sent off, with a red card or with two yellow ones, misses
 *   their team's next match.
 * - So does one who reaches the tournament's limit of yellow cards over
 *   several matches, and again each time they reach it anew. The two of a
 *   player sent off for them don't count towards it; a single one does,
 *   even when a red card followed.
 * - The count of yellow cards starts again when a team gets to the
 *   playoffs. A match still to be missed is missed there.
 *
 * A match is missed when it has a result, in the order matches are played:
 * the app doesn't know who was on the field. A player with two reasons at
 * once misses two matches.
 */
class Suspensions
{
    /** Sent off, with a red card or with two yellow ones. */
    public const SENT_OFF = 'sent_off';

    /** Reached the tournament's limit of yellow cards. */
    public const YELLOW_CARDS = 'yellow_cards';

    /**
     * Why each player still has matches to miss, one reason a match, by
     * team and then by player.
     *
     * @var array<int, array<int, list<string>>>
     */
    private array $pending = [];

    /**
     * The match where each player earned the latest of those, by team and
     * then by player: what tells one suspension from the next.
     *
     * @var array<int, array<int, int>>
     */
    private array $earnedIn = [];

    /**
     * The players who missed each match, by match and then by team.
     *
     * @var array<int, array<int, list<int>>>
     */
    private array $missed = [];

    /**
     * The teams with a match still to be played, by their id.
     *
     * @var array<int, true>
     */
    private array $stillPlaying = [];

    private function __construct(Tournament $tournament)
    {
        // Only where players are shown cards: nothing else suspends them.
        if (! $tournament->sport->hasCards()) {
            return;
        }

        $fixtures = $tournament->fixtures()->asPlayed()->toBase()->get(['id', 'stage', 'home_team_id', 'away_team_id', 'home_score']);
        $carded = FixturePlayer::query()
            ->whereIn('fixture_id', $tournament->fixtures()->withResult()->select('id'))
            ->where(fn (Builder $query) => $query->where('yellow_cards', '>', 0)->orWhere('red_card', true))
            ->toBase()
            ->get(['fixture_id', 'team_id', 'user_id', 'yellow_cards', 'red_card'])
            ->groupBy('fixture_id');

        $limit = $tournament->yellow_card_limit;
        $yellows = [];
        $inPlayoffs = [];

        foreach ($fixtures as $fixture) {
            $teams = [(int) $fixture->home_team_id, (int) $fixture->away_team_id];

            if (null === $fixture->home_score) {
                $this->stillPlaying += array_fill_keys($teams, true);

                continue;
            }

            foreach ($teams as $teamId) {
                if (Stage::Regular->value !== (int) $fixture->stage && ! isset($inPlayoffs[$teamId])) {
                    $inPlayoffs[$teamId] = true;
                    $yellows[$teamId] = [];
                }

                // Before this match's own cards: those are for the next one.
                foreach ($this->pending[$teamId] ?? [] as $userId => $reasons) {
                    $this->missed[(int) $fixture->id][$teamId][] = $userId;
                    $this->pending[$teamId][$userId] = array_slice($reasons, 1);
                }

                $this->pending[$teamId] = array_filter($this->pending[$teamId] ?? []);
            }

            foreach ($carded->get($fixture->id, []) as $noted) {
                [$teamId, $userId, $shown] = [(int) $noted->team_id, (int) $noted->user_id, (int) $noted->yellow_cards];

                if ($noted->red_card || $shown >= 2) {
                    $this->pending[$teamId][$userId][] = self::SENT_OFF;
                    $this->earnedIn[$teamId][$userId] = (int) $fixture->id;
                }

                if (1 === $shown) {
                    $count = $yellows[$teamId][$userId] = ($yellows[$teamId][$userId] ?? 0) + 1;

                    if (null !== $limit && 0 === $count % $limit) {
                        $this->pending[$teamId][$userId][] = self::YELLOW_CARDS;
                        $this->earnedIn[$teamId][$userId] = (int) $fixture->id;
                    }
                }
            }
        }
    }

    public static function of(Tournament $tournament): self
    {
        return new self($tournament);
    }

    /**
     * The players who missed a match, by their team's id: the ones who had
     * a match to miss when it was played. Empty for a match without a
     * result.
     *
     * @return array<int, list<int>>
     */
    public function missedIn(int $fixtureId): array
    {
        return $this->missed[$fixtureId] ?? [];
    }

    /**
     * The players who miss their team's next match, as the API sends
     * them: by team and then by name, each with how many matches they
     * still have to miss and why. Only of teams with a match left to play
     * in the tournament, and only the players they still have.
     *
     * @param  int|null  $teamId  to tell of one team alone
     * @return list<array{player: array<string, mixed>, team: array<string, mixed>, matches: int, reasons: list<string>}>
     */
    public function pending(?int $teamId = null): array
    {
        return $this->rows(null === $teamId ? null : [$teamId]);
    }

    /**
     * What a user has to be told: the matches they have to miss as a
     * player, and the ones the players of the teams they captain do, by
     * team and then by name. Each row says whether it is their own, and in
     * which match the latest was earned, so being suspended again later is
     * told apart from this time.
     *
     * @param  list<int>  $teamIds  the teams they play on or captain
     * @param  list<int>  $captained  the ones they captain
     * @return list<array{player: array<string, mixed>, team: array<string, mixed>, matches: int, reasons: list<string>, fixture_id: int, own: bool}>
     */
    public function toldTo(int $userId, array $teamIds, array $captained): array
    {
        $told = [];

        foreach ($this->rows($teamIds) as $row) {
            $own = $userId === $row['player']['id'];

            // A teammate's is for the team's captain alone.
            if ($own || in_array($row['team']['id'], $captained, true)) {
                $told[] = [...$row, 'fixture_id' => $this->earnedIn[$row['team']['id']][$row['player']['id']], 'own' => $own];
            }
        }

        return $told;
    }

    /**
     * @param  list<int>|null  $teamIds  to tell of some teams alone
     * @return list<array{player: array<string, mixed>, team: array<string, mixed>, matches: int, reasons: list<string>}>
     */
    private function rows(?array $teamIds): array
    {
        $pending = array_filter(array_intersect_key($this->pending, $this->stillPlaying));

        if (null !== $teamIds) {
            $pending = array_intersect_key($pending, array_fill_keys($teamIds, true));
        }

        if ([] === $pending) {
            return [];
        }

        $teams = Team::findMany(array_keys($pending), ['id', 'team_name'])->keyBy('id');
        $rows = TeamMember::query()
            ->whereIn('team_id', $teams->keys())
            ->whereHas('user')
            ->with('user.profile')
            ->get()
            ->filter(fn (TeamMember $member): bool => isset($pending[$member->team_id][$member->user_id]))
            ->map(fn (TeamMember $member): array => self::row($member->user, $teams[$member->team_id], $pending[$member->team_id][$member->user_id]));

        return $rows
            ->sortBy(fn (array $row): string => PlayerStats::byName(['name' => $row['team']['team_name'], 'first_name' => null, 'last_name' => null])."\0".PlayerStats::byName($row['player']))
            ->values()
            ->all();
    }

    /**
     * @param  list<string>  $reasons  one for each match to miss
     * @return array{player: array<string, mixed>, team: array<string, mixed>, matches: int, reasons: list<string>}
     */
    private static function row(User $user, Team $team, array $reasons): array
    {
        return [
            'player' => $user->toPublicArray(),
            'team' => $team->only(['id', 'team_name']),
            'matches' => count($reasons),
            'reasons' => array_values(array_unique($reasons)),
        ];
    }
}
