<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Tournament;
use Illuminate\Http\JsonResponse;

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

        return response()->json(['success' => true, 'data' => $tournament->standings()], $this->successStatus);
    }
}
