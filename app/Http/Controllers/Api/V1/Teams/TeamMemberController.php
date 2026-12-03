<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\TeamMember;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;

class TeamMemberController extends Controller
{
    public function getTeamMembers(int $id): JsonResponse
    {
        $teamMembers = TeamMember::where('team_id', $id)->get();

        return response()->json(['success' => true, 'members' => $teamMembers], $this->successStatus);
    }

    public function addUserToTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'team_id' => 'required|integer|exists:teams,id,deleted_at,NULL',
            'user_id' => 'required|integer|exists:users,id',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        TeamMember::firstOrCreate($request->only(['team_id', 'user_id']));

        return response()->json(['success' => true, 'message' => 'Usuario agregado al equipo correctamente.'], $this->successStatus);
    }

    public function dropUserFromTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'team_id' => 'required|integer',
            'user_id' => 'required|integer',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $teamMember = TeamMember::where($request->only(['team_id', 'user_id']))->first();

        if (null === $teamMember) {
            return response()->json(['success' => false, 'message' => 'El usuario no pertenece al equipo.'], $this->notFoundStatus);
        }

        $teamMember->delete();

        return response()->json(['success' => true, 'message' => 'Usuario eliminado del equipo correctamente.'], $this->successStatus);
    }
}
