<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use App\Support\Playoffs;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * The knockout rounds after the regular ones. Their matches are fixtures
 * like any other: they are listed, moved and given results as those are.
 * Messages call them what the tournament's sport does.
 */
class PlayoffController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const CREATE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede crear la %s de sus torneos.';

    private const DELETE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede eliminar la %s de sus torneos.';

    private const UNFINISHED_MESSAGE = 'Todos los partidos de las jornadas deben tener resultado antes de crear la %s.';

    private const TOO_FEW_TEAMS_MESSAGE = 'El torneo no tiene suficientes equipos para esa %s.';

    private const HAS_RESULTS_MESSAGE = 'La %s ya tiene resultados. Quítalos para poder eliminarla.';

    /** How many teams may go on. */
    private const SIZES = [2, 4, 8, 16];

    /**
     * Makes the playoffs between the first teams in the standings, and
     * answers with the whole schedule. As with the fixtures, a tournament
     * that has playoffs keeps them.
     */
    public function createPlayoffs(int $id, Request $request): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => $this->named(self::CREATE_NOT_RESPONSIBLE_MESSAGE, $tournament)], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), ['teams' => ['required', 'integer', Rule::in(self::SIZES)]]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $problem = $tournament->whileLocked(
            fn (Tournament $tournament): ?string => $this->makePlayoffs($tournament, $request->integer('teams')),
        );

        if (null !== $problem) {
            return response()->json(['success' => false, 'message' => $this->named($problem, $tournament)], $this->conflictStatus);
        }

        return response()->json([
            'success' => true,
            'message' => Str::ucfirst($this->named('%s creada correctamente.', $tournament)),
            'data' => $tournament->schedule()->get(),
        ], $this->successStatus);
    }

    /**
     * Deletes the playoffs, to correct a regular result or choose another
     * number of teams. Succeeds when there are none.
     */
    public function deletePlayoffs(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => $this->named(self::DELETE_NOT_RESPONSIBLE_MESSAGE, $tournament)], $this->forbiddenStatus);
        }

        $isGone = $tournament->whileLocked(function (Tournament $tournament): bool {
            if ($tournament->fixtures()->playoffs()->withResult()->exists()) {
                return false;
            }

            $tournament->fixtures()->playoffs()->delete();

            return true;
        });

        if (! $isGone) {
            return response()->json(['success' => false, 'message' => $this->named(self::HAS_RESULTS_MESSAGE, $tournament)], $this->conflictStatus);
        }

        return response()->json(['success' => true, 'message' => Str::ucfirst($this->named('%s eliminada correctamente.', $tournament))], $this->successStatus);
    }

    /**
     * Returns why it couldn't, or null.
     */
    private function makePlayoffs(Tournament $tournament, int $size): ?string
    {
        if ($tournament->fixtures()->playoffs()->exists()) {
            return null;
        }

        if (! $tournament->fixtures()->exists() || $tournament->fixtures()->whereNull('home_score')->exists()) {
            return self::UNFINISHED_MESSAGE;
        }

        $standings = collect($tournament->standings());
        $existing = Team::whereIn('id', $standings->pluck('team.id'))->pluck('id');

        // Nothing tells apart the teams that share a position: their order,
        // and so which of them go on, is drawn. Deleted teams can't go on.
        $teams = $standings
            ->groupBy('position')
            ->flatMap(fn ($level) => $level->pluck('team.id')->shuffle())
            ->intersect($existing)
            ->take($size)
            ->values();

        if ($teams->count() < $size) {
            return self::TOO_FEW_TEAMS_MESSAGE;
        }

        Playoffs::start($tournament, $teams->all());

        return null;
    }

    /**
     * Puts in a message what the tournament's sport calls its playoffs.
     */
    private function named(string $message, Tournament $tournament): string
    {
        return sprintf($message, $tournament->sport->playoffsName());
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
