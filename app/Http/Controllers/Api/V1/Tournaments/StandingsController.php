<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Team;
use App\Models\Tournament;
use App\Support\Standings;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;

class StandingsController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    /**
     * The tournament's table, for anyone signed in. It has every team in
     * the schedule, even before its first result, and is worked out each
     * time, so it always matches the results. Empty without a schedule.
     */
    public function getStandings(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $fixtures = $tournament->fixtures()->get();

        // With the ones deleted since, which keep their matches. By name, as
        // teams that share a position are listed.
        $teams = Team::withTrashed()
            ->whereIn('id', $fixtures->pluck('home_team_id')->merge($fixtures->pluck('away_team_id'))->unique())
            ->get(['id', 'team_name'])
            ->sortBy(fn (Team $team): string => Str::lower(Str::ascii($team->team_name)))
            ->keyBy('id');

        $results = $fixtures->whereNotNull('home_score')->map(fn (Fixture $fixture): array => [
            'home' => $fixture->home_team_id,
            'away' => $fixture->away_team_id,
            'home_score' => $fixture->home_score,
            'away_score' => $fixture->away_score,
        ]);

        $table = array_map(function (array $row) use ($teams): array {
            ['position' => $position, 'team_id' => $teamId] = $row;
            unset($row['position'], $row['team_id']);

            return ['position' => $position, 'team' => $teams[$teamId]->only(['id', 'team_name']), ...$row];
        }, Standings::table($teams->modelKeys(), $results->values()->all()));

        return response()->json(['success' => true, 'data' => $table], $this->successStatus);
    }
}
