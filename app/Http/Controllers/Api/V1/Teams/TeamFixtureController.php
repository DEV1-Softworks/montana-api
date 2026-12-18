<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Team;
use Illuminate\Http\JsonResponse;

class TeamFixtureController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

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
}
