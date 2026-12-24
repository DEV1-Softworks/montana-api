<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Tournament;
use App\Models\User;
use App\Support\GroupDraw;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

/**
 * The groups of a tournament that has more than one. The app draws which
 * team goes in which, and the responsible user of its league may then move
 * any of them. Once the tournament has fixtures its groups stay as they
 * are: the fixtures were made from them.
 */
class TournamentGroupController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede armar los grupos de sus torneos.';

    private const ONE_GROUP_MESSAGE = 'El torneo es de un solo grupo. Elige cuántos grupos tiene para poder armarlos.';

    private const HAS_FIXTURES_MESSAGE = 'El torneo ya tiene partidos. Elimínalos para poder cambiar los grupos.';

    private const NOT_IN_TOURNAMENT_MESSAGE = 'Ese equipo no está en el torneo.';

    /**
     * Draws every team into a group, the ones that had one too, and
     * returns the teams as GET /tournaments/{id}/teams does. Each call is
     * a new draw.
     */
    public function drawGroups(int $id): JsonResponse
    {
        return $this->change($id, function (Tournament $tournament): JsonResponse {
            $teams = $tournament->teamsWithGroups()->modelKeys();

            foreach (GroupDraw::deal($teams, array_fill(1, $tournament->group_count, 0)) as $team => $group) {
                $tournament->teamEntries()->where('team_id', $team)->update(['group_number' => $group]);
            }

            return response()->json([
                'success' => true,
                'message' => 'Grupos sorteados correctamente.',
                'data' => $tournament->teamsWithGroups(),
            ], $this->successStatus);
        });
    }

    /**
     * Puts a team in a group, whether it had one or not. Putting it in the
     * one it is in succeeds, and changes nothing.
     */
    public function updateTeamGroup(int $id, int $teamId, Request $request): JsonResponse
    {
        return $this->change($id, function (Tournament $tournament) use ($teamId, $request): JsonResponse {
            $validator = Validator::make($request->all(), [
                'group_number' => 'required|bail|integer|between:1,'.$tournament->group_count,
            ]);

            if ($validator->fails()) {
                return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
            }

            // Deleted teams are left out, as they are from the tournament's list.
            if (! $tournament->teamsWithGroups()->contains('id', $teamId)) {
                return response()->json(['success' => false, 'message' => self::NOT_IN_TOURNAMENT_MESSAGE], $this->notFoundStatus);
            }

            $tournament->teamEntries()->where('team_id', $teamId)->update(['group_number' => $request->integer('group_number')]);

            return response()->json(['success' => true, 'message' => 'Equipo cambiado de grupo correctamente.'], $this->successStatus);
        });
    }

    /**
     * Makes a change to the groups of a tournament that has them and has
     * no fixtures yet, for the responsible user of its league; anyone else
     * is turned away before their input is even checked. Locked, so the
     * fixtures can't be made from another phone halfway through.
     *
     * @param  callable(Tournament): JsonResponse  $change
     */
    private function change(int $id, callable $change): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if (! $tournament->league->isManagedBy($user)) {
            return response()->json(['success' => false, 'message' => self::NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        return $tournament->whileLocked(function (Tournament $tournament) use ($change): JsonResponse {
            if (! $tournament->hasGroups()) {
                return response()->json(['success' => false, 'message' => self::ONE_GROUP_MESSAGE], $this->conflictStatus);
            }

            if ($tournament->fixtures()->exists()) {
                return response()->json(['success' => false, 'message' => self::HAS_FIXTURES_MESSAGE], $this->conflictStatus);
            }

            return $change($tournament);
        });
    }
}
