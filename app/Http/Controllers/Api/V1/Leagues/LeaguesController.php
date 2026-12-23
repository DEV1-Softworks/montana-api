<?php

namespace App\Http\Controllers\Api\V1\Leagues;

use App\Enums\LeagueTimezone;
use App\Http\Controllers\Controller;
use App\Models\League;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class LeaguesController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Liga no encontrada.';

    private const UPDATE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede modificarla.';

    private const DELETE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede eliminarla.';

    /**
     * What a league needs, on create and update. Who is responsible for it
     * is not up to the client: whoever creates a league is, for good.
     */
    private const RULES = [
        'league_name' => 'required|string|max:255',
        'address' => 'required|string|max:255',
        'latitude' => 'required|numeric|between:-90,90',
        'longitude' => 'required|numeric|between:-180,180',
    ];

    /**
     * With the time zone its matches' times are in, which is optional: a
     * new league that doesn't say gets the usual one, and a league changed
     * without saying keeps the one it has.
     *
     * @return array<string, string|list<mixed>>
     */
    private function rules(): array
    {
        return [...self::RULES, 'timezone' => ['sometimes', 'bail', 'string', Rule::enum(LeagueTimezone::class)]];
    }

    /**
     * Creates a league the signed-in user is responsible for. A
     * `responsible_user_id` in the request is ignored, so nobody can put a
     * league in someone else's name.
     */
    public function createLeague(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $league = League::create([...$validator->validated(), 'responsible_user_id' => Auth::id()]);

        return response()->json([
            'success' => true,
            'message' => 'Liga creada correctamente',
            // Read back, so values come out as the database keeps them
            // (e.g. the coordinates as text, and its time zone when it
            // didn't say one).
            'data' => $league->refresh(),
        ], $this->successStatus);
    }

    public function getAllLeagues(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => League::all()], $this->successStatus);
    }

    /**
     * Only the league's responsible user may change it, and never who is
     * responsible for it. Anyone else is turned away before their input is
     * even checked.
     */
    public function updateLeague(int $id, Request $request): JsonResponse
    {
        $league = League::find($id);

        if (null === $league) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if (! $league->isManagedBy($user)) {
            return response()->json(['success' => false, 'message' => self::UPDATE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $league->update($validator->validated());

        return response()->json(['success' => true, 'message' => 'Liga actualizada correctamente'], $this->successStatus);
    }

    /**
     * Only the league's responsible user may delete it.
     */
    public function deleteLeague(int $id): JsonResponse
    {
        $league = League::find($id);

        if (null === $league) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if (! $league->isManagedBy($user)) {
            return response()->json(['success' => false, 'message' => self::DELETE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $league->delete();

        return response()->json(['success' => true, 'message' => 'Liga eliminada correctamente'], $this->successStatus);
    }
}
