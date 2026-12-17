<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

class TeamsController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    private const NOT_CAPTAIN_MESSAGE = 'Acceso denegado. No eres el capitán del equipo o un administrador.';

    /**
     * What a team needs, on create and update. Text fits its column, and
     * the logo is an https link, so it can't be a `javascript:` one.
     */
    private const TEAM_RULES = [
        'team_name' => 'required|string|max:255',
        'foundation_date' => 'required|date',
        'team_logo' => 'nullable|string|max:255|url:https',
        'brochure' => 'nullable|string|max:255',
    ];

    /**
     * Creates a team captained by the signed-in user, and returns it as
     * GET /teams/{id} would, so clients learn its id.
     */
    public function createTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), self::TEAM_RULES);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        // Workflow for uploading pictures

        $team = Team::create([
            ...$request->only(['team_name', 'team_logo', 'foundation_date', 'brochure']),
            'captain_user_id' => Auth::id(),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Equipo creado correctamente.',
            // Read back, so values come out as the database keeps them
            // (e.g. the foundation date with its time).
            'data' => $team->refresh(),
        ], $this->successStatus);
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

    /**
     * The teams captained by whoever has this exact email, by name, so a
     * league's responsible user can find the one to put in a tournament.
     */
    public function lookupTeams(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'email' => 'required|string|email',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $captain = User::findByEmail($request->string('email')->value());

        if (null === $captain) {
            return response()->json(['success' => false, 'message' => 'No encontramos a nadie con ese correo.'], $this->notFoundStatus);
        }

        $teams = $captain->captainedTeams()->orderBy('team_name')->orderBy('id')->get();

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
        $validator = Validator::make($request->all(), self::TEAM_RULES);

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
