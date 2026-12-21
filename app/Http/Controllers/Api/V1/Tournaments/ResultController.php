<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Enums\Stage;
use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Tournament;
use App\Models\User;
use App\Support\Playoffs;
use Closure;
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

    private const HAS_PLAYOFFS_MESSAGE = 'El torneo ya tiene %s. Elimínala para poder cambiar los resultados de las jornadas.';

    private const SETTLED_MESSAGE = 'El siguiente partido de la %s ya tiene resultado. Quítalo para poder cambiar este.';

    private const THIRD_PLACE_SETTLED_MESSAGE = 'El partido por el tercer lugar ya tiene resultado. Quítalo para poder cambiar este.';

    private const SECOND_LEG_SETTLED_MESSAGE = 'El partido de vuelta ya tiene resultado. Quítalo para poder cambiar el de ida.';

    private const POSTPONED_MESSAGE = 'El partido está pospuesto. Reprográmalo antes de registrar su resultado.';

    private const FIRST_LEG_FIRST_MESSAGE = 'Registra primero el resultado del partido de ida.';

    private const NEEDS_PENALTIES_MESSAGE = 'En la %s no puede haber empate: escribe los penales.';

    private const NEEDS_A_WINNER_MESSAGE = 'En la %s no puede haber empate: escribe el marcador con el tiempo extra.';

    private const LEVEL_NEEDS_PENALTIES_MESSAGE = 'El marcador global no puede quedar empatado: escribe los penales.';

    private const LEVEL_NEEDS_A_WINNER_MESSAGE = 'El marcador global no puede quedar empatado: escribe el marcador con el tiempo extra.';

    private const FEWER_THAN_NOTED_MESSAGE = 'Los jugadores de %s tienen registrados más %s que ese marcador. Corrige primero quién anotó.';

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
     * loses by its sport's score. A playoff tie can't end level: the match
     * that decides it takes the penalties too in the sports that have
     * them, and is refused in the others. In a tie of two matches that is
     * the second, by the score over both, so the first can end in a draw
     * and has to have its result before. It replaces any result the match
     * had. A postponed match has to be given its day first: the one it
     * keeps is not when it was played.
     *
     * What was noted of its players goes by the result: a score can't be
     * lower than what a team's players scored, and when a team didn't show
     * up there is nothing left to tell of them.
     */
    public function recordResult(int $id, int $fixtureId, Request $request): JsonResponse
    {
        return $this->change($id, $fixtureId, function (Fixture $fixture) use ($request): JsonResponse {
            if ($fixture->isPostponed()) {
                return response()->json(['success' => false, 'message' => self::POSTPONED_MESSAGE], $this->conflictStatus);
            }

            $sport = $fixture->tournament->sport;
            $firstLeg = Playoffs::firstLegOf($fixture);

            if (null !== $firstLeg && null === $firstLeg->home_score) {
                return response()->json(['success' => false, 'message' => self::FIRST_LEG_FIRST_MESSAGE], $this->conflictStatus);
            }

            $needsPenalties = null === $firstLeg
                ? sprintf(self::NEEDS_PENALTIES_MESSAGE, $sport->playoffsName())
                : self::LEVEL_NEEDS_PENALTIES_MESSAGE;

            $validator = Validator::make($request->all(), $this->rules($fixture, $firstLeg, $request), [
                'no_show_team_id.in' => 'Ese equipo no juega este partido.',
                'home_penalties.required' => $needsPenalties,
                'away_penalties.required' => $needsPenalties,
            ], [
                'home_score' => $sport->scoreName().' del local',
                'away_score' => $sport->scoreName().' del visitante',
            ]);

            if ($validator->fails()) {
                return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
            }

            $result = $validator->validated();
            $outscored = $this->teamWithMoreNotedThan($fixture, $result);

            if (null !== $outscored) {
                return response()->json([
                    'success' => false,
                    'message' => sprintf(self::FEWER_THAN_NOTED_MESSAGE, $outscored, $sport->scoreName()),
                ], $this->conflictStatus);
            }

            if (isset($result['no_show_team_id'])) {
                $fixture->players()->delete();

                $homeIsMissing = (int) $result['no_show_team_id'] === $fixture->home_team_id;
                $result['home_score'] = $homeIsMissing ? 0 : $sport->noShowScore();
                $result['away_score'] = $homeIsMissing ? $sport->noShowScore() : 0;
            }

            $fixture->update([...self::NO_RESULT, ...$result]);

            return $this->changed($fixture, 'Resultado guardado correctamente.');
        });
    }

    /**
     * @param  Fixture|null  $firstLeg  of the tie this match is the second leg of
     * @return array<string, list<mixed>>
     */
    private function rules(Fixture $fixture, ?Fixture $firstLeg, Request $request): array
    {
        if ($request->filled('no_show_team_id')) {
            return ['no_show_team_id' => ['integer', Rule::in([$fixture->home_team_id, $fixture->away_team_id])]];
        }

        $goals = ['required', 'integer', 'between:0,'.self::MAX_SCORE];
        $rules = ['home_score' => $goals, 'away_score' => $goals];

        // What each team brings from the first leg, where they played on
        // the other side.
        $isLevel = $request->filled(['home_score', 'away_score'])
            && $request->integer('home_score') + (int) $firstLeg?->away_score === $request->integer('away_score') + (int) $firstLeg?->home_score;

        // Penalties sent with any other score, in the regular rounds or in
        // a first leg don't count.
        if (! $fixture->isPlayoff() || 1 === $fixture->leg || ! $isLevel) {
            return $rules;
        }

        $sport = $fixture->tournament->sport;

        if (! $sport->hasPenalties()) {
            $message = null === $firstLeg ? sprintf(self::NEEDS_A_WINNER_MESSAGE, $sport->playoffsName()) : self::LEVEL_NEEDS_A_WINNER_MESSAGE;
            $refuse = fn (string $attribute, mixed $value, Closure $fail) => $fail($message);

            return [...$rules, 'away_score' => [...$goals, $refuse]];
        }

        // Compared as numbers: "4" and 4 are a draw too.
        $decided = function (string $attribute, mixed $value, Closure $fail) use ($request): void {
            if ($request->integer('home_penalties') === $request->integer('away_penalties')) {
                $fail('Los penales no pueden terminar en empate.');
            }
        };

        return [...$rules, 'home_penalties' => $goals, 'away_penalties' => [...$goals, $decided]];
    }

    /**
     * The name of the team whose players were noted as scoring more than
     * a new score gives it, if there is one.
     *
     * @param  array<string, mixed>  $result  as validated
     */
    private function teamWithMoreNotedThan(Fixture $fixture, array $result): ?string
    {
        if (isset($result['no_show_team_id'])) {
            return null;
        }

        $noted = $fixture->players()->selectRaw('team_id, sum(scores) as scores')->groupBy('team_id')->toBase()->pluck('scores', 'team_id');

        return match (true) {
            (int) $noted->get($fixture->home_team_id) > (int) $result['home_score'] => $fixture->homeTeam->team_name,
            (int) $noted->get($fixture->away_team_id) > (int) $result['away_score'] => $fixture->awayTeam->team_name,
            default => null,
        };
    }

    /**
     * Leaves the match as not played, e.g. when its result was meant for
     * another one, and takes what was noted of its players with it.
     * Succeeds when it had none.
     */
    public function clearResult(int $id, int $fixtureId): JsonResponse
    {
        return $this->change($id, $fixtureId, function (Fixture $fixture): JsonResponse {
            $fixture->players()->delete();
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
            $settledBy = Playoffs::settledBy($fixture);
            $problem = match (true) {
                ! $fixture->isPlayoff() && $tournament->fixtures()->playoffs()->exists() => self::HAS_PLAYOFFS_MESSAGE,
                null === $settledBy => null,
                $settledBy->stage === $fixture->stage => self::SECOND_LEG_SETTLED_MESSAGE,
                Stage::ThirdPlace === $settledBy->stage => self::THIRD_PLACE_SETTLED_MESSAGE,
                default => self::SETTLED_MESSAGE,
            };

            if (null !== $problem) {
                return response()->json([
                    'success' => false,
                    'message' => sprintf($problem, $tournament->sport->playoffsName()),
                ], $this->conflictStatus);
            }

            // The same one the tournament was locked as.
            $fixture->setRelation('tournament', $tournament);

            return $change($fixture);
        });
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
