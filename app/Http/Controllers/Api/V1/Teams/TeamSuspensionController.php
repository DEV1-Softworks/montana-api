<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tournament;
use App\Support\Suspensions;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

/**
 * The players who have to miss their team's next match in a tournament
 * because of their cards: what its captain needs to know before it, and
 * what each of them has to be told.
 */
class TeamSuspensionController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    /**
     * The team's suspended players in every tournament where it has a
     * match left to play, by tournament and then by name. For anyone
     * signed in, like the tournament's own list. Always empty in the
     * sports without cards.
     */
    public function getSuspensions(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $toPlay = Fixture::query()
            ->whereNull('home_score')
            ->where(fn (Builder $query) => $query->where('home_team_id', $team->id)->orWhere('away_team_id', $team->id))
            ->select('tournament_id');

        $suspended = Tournament::query()
            ->whereHas('league')
            ->whereIn('id', $toPlay)
            ->orderBy('tournament_name')
            ->orderBy('id')
            ->get()
            ->flatMap(fn (Tournament $tournament): array => array_map(fn (array $row): array => [
                'tournament' => $tournament->only(['id', 'league_id', 'tournament_name']),
                'player' => $row['player'],
                'matches' => $row['matches'],
                'reasons' => $row['reasons'],
            ], Suspensions::of($tournament)->pending($team->id)));

        return response()->json(['success' => true, 'data' => $suspended->values()], $this->successStatus);
    }

    /**
     * What the signed-in user has to be told: the matches they have to
     * miss as a player, and the ones the players of the teams they captain
     * do, in every tournament where one of those teams has a match left to
     * play. By tournament, then by team and by name. Each comes with the
     * match where it was earned, so the device can tell them once of
     * each, and with whether it is their own. Always empty in the sports
     * without cards.
     */
    public function getUserSuspensions(): JsonResponse
    {
        $userId = (int) Auth::id();
        $captained = Team::query()->where('captain_user_id', $userId)->pluck('id')->all();
        $played = TeamMember::query()->where('user_id', $userId)->pluck('team_id')->all();
        $teams = array_values(array_unique([...$captained, ...$played]));

        $toPlay = Fixture::query()
            ->whereNull('home_score')
            ->where(fn (Builder $query) => $query->whereIn('home_team_id', $teams)->orWhereIn('away_team_id', $teams))
            ->select('tournament_id');

        $suspensions = Tournament::query()
            ->whereHas('league')
            ->whereIn('id', $toPlay)
            ->orderBy('tournament_name')
            ->orderBy('id')
            ->get()
            ->flatMap(fn (Tournament $tournament): array => array_map(fn (array $row): array => [
                'tournament' => $tournament->only(['id', 'league_id', 'tournament_name']),
                ...$row,
            ], Suspensions::of($tournament)->toldTo($userId, $teams, $captained)));

        return response()->json(['success' => true, 'data' => $suspensions->values()], $this->successStatus);
    }
}
