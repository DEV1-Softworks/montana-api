<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

/**
 * How a match ended. Only the responsible user of the tournament's league
 * records it, corrects it or takes it back.
 */
class ResultController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const FIXTURE_NOT_FOUND_MESSAGE = 'Partido no encontrado.';

    private const NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede registrar los resultados de sus torneos.';

    /** The goals a team wins by when its rival doesn't show up, to none. */
    private const NO_SHOW_SCORE = 3;

    private const MAX_SCORE = 99;

    private const NO_RESULT = ['home_score' => null, 'away_score' => null, 'no_show_team_id' => null];

    /**
     * Takes either both scores, or the team that didn't show up, which
     * loses 3-0. It replaces any result the match had.
     */
    public function recordResult(int $id, int $fixtureId, Request $request): JsonResponse
    {
        return $this->change($id, $fixtureId, function (Fixture $fixture) use ($request): JsonResponse {
            $score = ['required', 'integer', 'between:0,'.self::MAX_SCORE];
            $validator = Validator::make($request->all(), $request->filled('no_show_team_id')
                ? ['no_show_team_id' => ['integer', Rule::in([$fixture->home_team_id, $fixture->away_team_id])]]
                : ['home_score' => $score, 'away_score' => $score], [
                    'no_show_team_id.in' => 'Ese equipo no juega este partido.',
                ]);

            if ($validator->fails()) {
                return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
            }

            $result = $validator->validated();

            if (isset($result['no_show_team_id'])) {
                $homeIsMissing = (int) $result['no_show_team_id'] === $fixture->home_team_id;
                $result['home_score'] = $homeIsMissing ? 0 : self::NO_SHOW_SCORE;
                $result['away_score'] = $homeIsMissing ? self::NO_SHOW_SCORE : 0;
            }

            $fixture->update([...self::NO_RESULT, ...$result]);

            return response()->json(['success' => true, 'message' => 'Resultado guardado correctamente.'], $this->successStatus);
        });
    }

    /**
     * Leaves the match as not played, e.g. when its result was meant for
     * another one. Succeeds when it had none.
     */
    public function clearResult(int $id, int $fixtureId): JsonResponse
    {
        return $this->change($id, $fixtureId, function (Fixture $fixture): JsonResponse {
            $fixture->update(self::NO_RESULT);

            return response()->json(['success' => true, 'message' => 'Resultado quitado correctamente.'], $this->successStatus);
        });
    }

    /**
     * Changes a match's result, if the caller may. Locked, so the schedule
     * can't be deleted from another phone just as its first result comes in.
     *
     * @param  callable(Fixture): JsonResponse  $change
     */
    private function change(int $id, int $fixtureId, callable $change): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        return $tournament->whileLocked(function (Tournament $tournament) use ($fixtureId, $change): JsonResponse {
            $fixture = $tournament->fixtures()->find($fixtureId);

            return null === $fixture
                ? response()->json(['success' => false, 'message' => self::FIXTURE_NOT_FOUND_MESSAGE], $this->notFoundStatus)
                : $change($fixture);
        });
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
