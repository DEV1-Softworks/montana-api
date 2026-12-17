<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

/**
 * The teams that play a tournament. Only the responsible user of its league
 * puts them in or takes them out: captains don't sign their teams up.
 */
class TournamentTeamController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const ADD_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede agregar equipos a sus torneos.';

    private const REMOVE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede quitar equipos de sus torneos.';

    /**
     * The tournament's teams, by name. Deleted teams are left out.
     */
    public function getTeams(int $id): JsonResponse
    {
        $tournament = $this->findTournament($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $teams = Team::whereIn('id', $tournament->teamEntries()->select('team_id'))
            ->orderBy('team_name')
            ->orderBy('id')
            ->get();

        return response()->json(['success' => true, 'data' => $teams], $this->successStatus);
    }

    /**
     * Adding a team that is already in succeeds without changing anything,
     * so adding it from two phones never shows an error.
     */
    public function addTeam(int $id, Request $request): JsonResponse
    {
        $tournament = $this->findTournament($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::ADD_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), [
            'team_id' => 'required|integer|exists:teams,id,deleted_at,NULL',
        ], [
            // Added without signal, and deleted by its captain before it was sent.
            'team_id.exists' => 'Ese equipo ya no existe.',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $tournament->teamEntries()->firstOrCreate(['team_id' => $request->integer('team_id')]);

        return response()->json(['success' => true, 'message' => 'Equipo agregado al torneo correctamente.'], $this->successStatus);
    }

    /**
     * Removing a team that isn't in succeeds without changing anything:
     * what the caller asked for already holds.
     */
    public function removeTeam(int $id, int $teamId): JsonResponse
    {
        $tournament = $this->findTournament($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::REMOVE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $removed = $tournament->teamEntries()->where('team_id', $teamId)->delete();

        return response()->json([
            'success' => true,
            'message' => $removed > 0 ? 'Equipo quitado del torneo correctamente.' : 'El equipo no estaba en el torneo.',
        ], $this->successStatus);
    }

    /**
     * A tournament whose league still exists: deleting a league takes its
     * tournaments with it.
     */
    private function findTournament(int $id): ?Tournament
    {
        return Tournament::whereHas('league')->with('league')->find($id);
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
