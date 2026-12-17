<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Tournament;
use App\Models\User;
use App\Support\Playoffs;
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

    private const HAS_PLAYOFFS_MESSAGE = 'El torneo ya tiene liguilla. Elimínala para poder cambiar los resultados de las jornadas.';

    private const SETTLED_MESSAGE = 'El siguiente partido de la liguilla ya tiene resultado. Quítalo para poder cambiar este.';

    private const NEEDS_PENALTIES_MESSAGE = 'En la liguilla no puede haber empate: escribe los penales.';

    /** The goals a team wins by when its rival doesn't show up, to none. */
    private const NO_SHOW_SCORE = 3;

    private const MAX_SCORE = 99;

    private const NO_RESULT = [
        'home_score' => null,
        'away_score' => null,
        'home_penalties' => null,
        'away_penalties' => null,
        'no_show_team_id' => null,
    ];

    /**
     * Takes either both scores, or the team that didn't show up, which
     * loses 3-0. A playoff match that ends in a draw takes the penalties
     * too. It replaces any result the match had.
     */
    public function recordResult(int $id, int $fixtureId, Request $request): JsonResponse
    {
        return $this->change($id, $fixtureId, function (Fixture $fixture) use ($request): JsonResponse {
            $validator = Validator::make($request->all(), $this->rules($fixture, $request), [
                'no_show_team_id.in' => 'Ese equipo no juega este partido.',
                'home_penalties.required' => self::NEEDS_PENALTIES_MESSAGE,
                'away_penalties.required' => self::NEEDS_PENALTIES_MESSAGE,
                'away_penalties.different' => 'Los penales no pueden terminar en empate.',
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

            return $this->changed($fixture, 'Resultado guardado correctamente.');
        });
    }

    /**
     * @return array<string, list<mixed>>
     */
    private function rules(Fixture $fixture, Request $request): array
    {
        if ($request->filled('no_show_team_id')) {
            return ['no_show_team_id' => ['integer', Rule::in([$fixture->home_team_id, $fixture->away_team_id])]];
        }

        $goals = ['required', 'integer', 'between:0,'.self::MAX_SCORE];
        $rules = ['home_score' => $goals, 'away_score' => $goals];

        // Penalties sent with any other score don't count.
        $isDraw = $request->filled(['home_score', 'away_score']) && $request->integer('home_score') === $request->integer('away_score');

        return $fixture->isPlayoff() && $isDraw
            ? [...$rules, 'home_penalties' => $goals, 'away_penalties' => [...$goals, 'different:home_penalties']]
            : $rules;
    }

    /**
     * Leaves the match as not played, e.g. when its result was meant for
     * another one. Succeeds when it had none.
     */
    public function clearResult(int $id, int $fixtureId): JsonResponse
    {
        return $this->change($id, $fixtureId, function (Fixture $fixture): JsonResponse {
            $fixture->update(self::NO_RESULT);

            return $this->changed($fixture, 'Resultado quitado correctamente.');
        });
    }

    /**
     * Once a match's result changes. In the playoffs that can make, change
     * or undo the next match, so the answer has them all, for clients to
     * show it without asking again.
     */
    private function changed(Fixture $fixture, string $message): JsonResponse
    {
        if (! $fixture->isPlayoff()) {
            return response()->json(['success' => true, 'message' => $message], $this->successStatus);
        }

        Playoffs::advance($fixture->tournament);

        return response()->json([
            'success' => true,
            'message' => $message,
            'data' => $fixture->tournament->schedule()->playoffs()->get(),
        ], $this->successStatus);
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

            if (null === $fixture) {
                return response()->json(['success' => false, 'message' => self::FIXTURE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
            }

            // The teams in the playoffs came from the regular results, and
            // each playoff match from the ones before it.
            $problem = match (true) {
                ! $fixture->isPlayoff() && $tournament->fixtures()->playoffs()->exists() => self::HAS_PLAYOFFS_MESSAGE,
                Playoffs::isSettled($fixture) => self::SETTLED_MESSAGE,
                default => null,
            };

            return null === $problem
                ? $change($fixture)
                : response()->json(['success' => false, 'message' => $problem], $this->conflictStatus);
        });
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
