<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

class TeamMemberController extends Controller
{
    private const TEAM_NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    private const NOT_ON_TEAM_MESSAGE = 'Solo el capitán y los jugadores del equipo pueden ver a sus integrantes.';

    private const ADD_NOT_CAPTAIN_MESSAGE = 'Solo el capitán puede agregar jugadores al equipo.';

    private const DROP_NOT_CAPTAIN_MESSAGE = 'Solo el capitán puede quitar a otros jugadores del equipo.';

    /**
     * The team's players with their names. Only the captain and the team's
     * own players may see them.
     */
    public function getTeamMembers(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::TEAM_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if (! $team->isCaptainedBy($user) && ! $team->hasMember($user)) {
            return response()->json(['success' => false, 'message' => self::NOT_ON_TEAM_MESSAGE], $this->forbiddenStatus);
        }

        $members = $team->members()
            ->whereHas('user')
            ->with('user.profile')
            ->orderBy('id')
            ->get()
            ->map(fn (TeamMember $member): array => [
                ...$member->attributesToArray(),
                // Names only: teammates never see each other's email, phone
                // or other profile details.
                'user' => $member->user->toPublicArray(),
            ]);

        return response()->json(['success' => true, 'members' => $members], $this->successStatus);
    }

    /**
     * Only the captain adds players.
     */
    public function addUserToTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'team_id' => 'required|integer|exists:teams,id,deleted_at,NULL',
            'user_id' => 'required|integer|exists:users,id',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        /** @var User $user */
        $user = Auth::user();
        $team = Team::findOrFail($request->integer('team_id'));

        if (! $team->isCaptainedBy($user)) {
            return response()->json(['success' => false, 'message' => self::ADD_NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $team->members()->firstOrCreate(['user_id' => $request->integer('user_id')]);

        return response()->json(['success' => true, 'message' => 'Usuario agregado al equipo correctamente.'], $this->successStatus);
    }

    /**
     * The captain drops any player; a player may also leave the team.
     *
     * Dropping someone who isn't on the team succeeds without changing
     * anything: what the caller asked for already holds. So a player
     * dropped from two phones, or who left while the captain's drop waited
     * for signal, never shows an error.
     *
     * Deleted teams count too: a player can still leave one, and its
     * captain can still drop its players. A team deleted while a player's
     * "leave" waited for signal then never shows an error either, and if
     * the team is ever restored, the people who left stay off it.
     */
    public function dropUserFromTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'team_id' => 'required|integer',
            'user_id' => 'required|integer',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $team = Team::withTrashed()->find($request->integer('team_id'));

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::TEAM_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();
        $playerId = $request->integer('user_id');

        if ($playerId !== $user->id && ! $team->isCaptainedBy($user)) {
            return response()->json(['success' => false, 'message' => self::DROP_NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $teamMember = $team->members()->where('user_id', $playerId)->first();

        if (null === $teamMember) {
            return response()->json(['success' => true, 'message' => 'El usuario no estaba en el equipo.'], $this->successStatus);
        }

        $teamMember->delete();

        return response()->json(['success' => true, 'message' => 'Usuario eliminado del equipo correctamente.'], $this->successStatus);
    }
}
