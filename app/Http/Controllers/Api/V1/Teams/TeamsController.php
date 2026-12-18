<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Enums\Sport;
use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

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

    private const IN_A_TOURNAMENT_MESSAGE = 'El equipo ya está en un torneo. Mientras lo esté no puede cambiar de deporte.';

    /**
     * @return array<string, string|list<mixed>>
     */
    private function rules(): array
    {
        return [...self::TEAM_RULES, 'sport' => ['bail', 'required', 'integer', Rule::enum(Sport::class)]];
    }

    /**
     * Creates a team captained by the signed-in user, and returns it as
     * GET /teams/{id} would, so clients learn its id.
     */
    public function createTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        // Workflow for uploading pictures

        $team = Team::create([
            ...$request->only(['team_name', 'sport', 'team_logo', 'foundation_date', 'brochure']),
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

    /**
     * A team in a tournament keeps its sport, which is the tournament's.
     */
    public function updateTeam(int $id, Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), $this->rules());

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

        // Locked, so it can't be put in a tournament of the sport it is
        // leaving at that very moment (see TournamentTeamController).
        $isSaved = DB::transaction(function () use ($team, $request): bool {
            $team = Team::lockForUpdate()->findOrFail($team->id);
            $team->fill($request->only(['team_name', 'sport', 'foundation_date', 'brochure']));

            if ($team->isDirty('sport') && $team->isInATournament()) {
                return false;
            }

            return $team->save();
        });

        if (! $isSaved) {
            return response()->json(['success' => false, 'error' => ['sport' => [self::IN_A_TOURNAMENT_MESSAGE]]], $this->badRequestStatus);
        }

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
