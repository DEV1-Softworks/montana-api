<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Team;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class TeamFixtureController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    /** The most moved matches listed at once: far more than anyone has to play. */
    private const MOST_MOVED = 50;

    /**
     * Every match of a team, in all its tournaments, in the order they are
     * played: so its players see when they play without opening each
     * tournament. For anyone signed in, like a tournament's schedule, which
     * already shows them.
     */
    public function getFixtures(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $team->schedule()->get()], $this->successStatus);
    }

    /**
     * The matches still to be played that were moved, of the teams the
     * signed-in user captains or plays on: what they have to be told. The
     * latest move comes first. Each comes like the matches of a team, with
     * its tournament.
     */
    public function getMovedFixtures(): JsonResponse
    {
        $userId = Auth::id();
        // Grouped, so teams that were deleted stay out of both.
        $teams = Team::query()
            ->where(fn (Builder $query) => $query
                ->where('captain_user_id', $userId)
                ->orWhereHas('members', fn (Builder $members) => $members->where('user_id', $userId)))
            ->select('id');

        $fixtures = Fixture::query()
            ->whereNotNull('moved_at')
            ->whereNull('home_score')
            // Which day it is depends on where the field is, so yesterday's
            // are sent too: the device leaves out the ones whose day passed.
            ->whereDate('match_date', '>=', now()->subDay()->toDateString())
            ->where(fn (Builder $query) => $query->whereIn('home_team_id', $teams)->orWhereIn('away_team_id', $teams))
            ->whereHas('tournament.league')
            ->with(['homeTeam:id,team_name', 'awayTeam:id,team_name', 'tournament:id,league_id,tournament_name,sport'])
            ->orderByDesc('moved_at')
            ->orderBy('id')
            ->limit(self::MOST_MOVED)
            ->get();

        return response()->json(['success' => true, 'data' => $fixtures], $this->successStatus);
    }
}
