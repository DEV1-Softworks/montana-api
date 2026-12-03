<?php

namespace App\Http\Controllers\Api\V1\Leagues;

use App\Http\Controllers\Controller;
use App\Models\League;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;

class LeaguesController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Liga no encontrada.';

    private const RULES = [
        'responsible_user_id' => 'required|integer|exists:users,id',
        'league_name' => 'required|string|max:255',
        'address' => 'required|string|max:255',
        'latitude' => 'required|numeric|between:-90,90',
        'longitude' => 'required|numeric|between:-180,180',
    ];

    public function createLeague(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), self::RULES);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        League::create($validator->validated());

        return response()->json(['success' => true, 'message' => 'Liga creada correctamente'], $this->successStatus);
    }

    public function getAllLeagues(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => League::all()], $this->successStatus);
    }

    public function updateLeague(int $id, Request $request): JsonResponse
    {
        $league = League::find($id);

        if (null === $league) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $validator = Validator::make($request->all(), self::RULES);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $league->update($validator->validated());

        return response()->json(['success' => true, 'message' => 'Liga actualizada correctamente'], $this->successStatus);
    }

    public function deleteLeague(int $id): JsonResponse
    {
        $league = League::find($id);

        if (null === $league) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $league->delete();

        return response()->json(['success' => true, 'message' => 'Liga eliminada correctamente'], $this->successStatus);
    }
}
