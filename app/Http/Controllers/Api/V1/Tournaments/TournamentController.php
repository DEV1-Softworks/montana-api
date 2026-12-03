<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Tournament;
use Illuminate\Http\JsonResponse;

class TournamentController extends Controller
{
    public function getTournamentsByLeague(int $leagueId): JsonResponse
    {
        $tournaments = Tournament::where('league_id', $leagueId)->get();

        return response()->json(['success' => true, 'data' => $tournaments], $this->successStatus);
    }
}
