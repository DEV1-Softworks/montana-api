<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Team;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

class TeamsController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    private const NOT_CAPTAIN_MESSAGE = 'Acceso denegado. No eres el capitán del equipo o un administrador.';

    public function createTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'team_name' => 'required',
            'foundation_date' => 'required|date',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        // Workflow for uploading pictures

        Team::create([
            ...$request->only(['team_name', 'team_logo', 'foundation_date', 'brochure']),
            'captain_user_id' => Auth::id(),
        ]);

        return response()->json(['success' => true, 'message' => 'Equipo creado correctamente.'], $this->successStatus);
    }

    public function getTeamsByUser(): JsonResponse
    {
        $teams = Team::where('captain_user_id', Auth::id())->get();

        return response()->json(['success' => true, 'data' => $teams], $this->successStatus);
    }

    /**
     * The teams the signed-in user plays on (GET /teams lists the ones they
     * captain). Teams they were dropped from, or that were deleted, are left
     * out.
     */
    public function getTeamsPlayedByUser(): JsonResponse
    {
        $teams = Team::whereHas('members', fn ($members) => $members->where('user_id', Auth::id()))
            ->orderBy('team_name')
            ->get();

        return response()->json(['success' => true, 'data' => $teams], $this->successStatus);
    }

    public function getTeamById(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $team], $this->successStatus);
    }

    public function updateTeam(int $id, Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'team_name' => 'required',
            'foundation_date' => 'required|date',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $team->isCaptainedBy(Auth::user())) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $team->update($request->only(['team_name', 'foundation_date', 'brochure']));

        return response()->json(['success' => true, 'message' => 'Equipo actualizado correctamente.'], $this->successStatus);
    }

    public function deleteTeam(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $team->isCaptainedBy(Auth::user())) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $team->delete();

        return response()->json(['success' => true, 'message' => 'Equipo eliminado correctamente.'], $this->successStatus);
    }
}
