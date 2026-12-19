<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Tournament;
use App\Models\User;
use App\Support\PlayerStats;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator as Validation;

/**
 * Who scored in a match and who was shown a card. Noting it is optional:
 * a match has its result without it. Only the responsible user of the
 * tournament's league notes it; anyone signed in sees it.
 */
class PlayerStatsController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const FIXTURE_NOT_FOUND_MESSAGE = 'Partido no encontrado.';

    private const NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede registrar los %s de sus torneos.';

    private const NO_RESULT_MESSAGE = 'Registra primero el resultado del partido.';

    private const NOT_PLAYED_MESSAGE = 'Este partido no se jugó: no hay nada que registrar de sus jugadores.';

    private const REPEATED_MESSAGE = 'Un jugador aparece más de una vez.';

    private const NOT_A_PLAYER_MESSAGE = 'Solo se pueden registrar jugadores de los equipos del partido.';

    private const TOO_MANY_MESSAGE = '%s anotó %d en el partido: sus jugadores no pueden sumar más %s.';

    private const MAX_SCORE = 99;

    /** Far more than two teams have. */
    private const MAX_PLAYERS = 200;

    /**
     * The tournament's scorers and the players shown a card, over all its
     * matches. Both are empty until someone notes them.
     */
    public function getTournamentStats(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => PlayerStats::ofTournament($tournament)], $this->successStatus);
    }

    /**
     * What was noted of a match's players, by team. The league's
     * responsible user gets every player of both teams, to pick from;
     * anyone else, only the ones with something to their name.
     */
    public function getMatchStats(int $id, int $fixtureId): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $fixture = $tournament->fixtures()->find($fixtureId);

        if (null === $fixture) {
            return response()->json(['success' => false, 'message' => self::FIXTURE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json([
            'success' => true,
            'data' => PlayerStats::ofMatch($fixture, $tournament->league->isManagedBy($this->user())),
        ], $this->successStatus);
    }

    /**
     * Replaces what was noted of a match's players with the ones sent:
     * what each scored and, in the sports that have them, their cards.
     * Players with nothing to their name are left out, so an empty list
     * takes it all back. The match needs a result, with both teams there,
     * and no team's players can have scored more than it did.
     */
    public function saveMatchStats(int $id, int $fixtureId, Request $request): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json([
                'success' => false,
                'message' => sprintf(self::NOT_RESPONSIBLE_MESSAGE, $tournament->sport->scorersName()),
            ], $this->forbiddenStatus);
        }

        // Locked, so the result can't change from another phone meanwhile.
        return $tournament->whileLocked(function (Tournament $tournament) use ($fixtureId, $request): JsonResponse {
            $fixture = $tournament->fixtures()->find($fixtureId);

            if (null === $fixture) {
                return response()->json(['success' => false, 'message' => self::FIXTURE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
            }

            if (! $fixture->wasPlayed()) {
                return response()->json([
                    'success' => false,
                    'message' => null === $fixture->home_score ? self::NO_RESULT_MESSAGE : self::NOT_PLAYED_MESSAGE,
                ], $this->conflictStatus);
            }

            $sport = $tournament->sport;
            $validator = Validator::make($request->all(), [
                'players' => ['present', 'array', 'max:'.self::MAX_PLAYERS],
                'players.*' => ['array'],
                'players.*.team_id' => ['required', 'integer', Rule::in([$fixture->home_team_id, $fixture->away_team_id])],
                'players.*.user_id' => ['required', 'integer'],
                'players.*.scores' => ['integer', 'between:0,'.self::MAX_SCORE],
                'players.*.yellow_cards' => ['integer', 'between:0,2'],
                'players.*.red_card' => ['boolean'],
            ], [], ['players.*.scores' => $sport->scoreName()]);

            $validator->after(function (Validation $validator) use ($fixture, $request, $sport): void {
                if ($validator->errors()->isEmpty()) {
                    $problem = $this->problemWith($fixture, collect($request->input('players')), $sport->scoreName());

                    if (null !== $problem) {
                        $validator->errors()->add('players', $problem);
                    }
                }
            });

            if ($validator->fails()) {
                return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
            }

            $noted = collect($request->input('players'))
                ->map(fn (array $player): array => [
                    'team_id' => (int) $player['team_id'],
                    'user_id' => (int) $player['user_id'],
                    'scores' => (int) ($player['scores'] ?? 0),
                    // In a sport without cards, the ones sent don't count.
                    'yellow_cards' => $sport->hasCards() ? (int) ($player['yellow_cards'] ?? 0) : 0,
                    'red_card' => $sport->hasCards() && filter_var($player['red_card'] ?? false, FILTER_VALIDATE_BOOLEAN),
                ])
                ->filter(fn (array $player): bool => $player['scores'] > 0 || $player['yellow_cards'] > 0 || $player['red_card']);

            $fixture->players()->delete();
            $fixture->players()->createMany($noted->all());

            return response()->json([
                'success' => true,
                'message' => 'Datos de los jugadores guardados correctamente.',
                'data' => PlayerStats::ofMatch($fixture, true),
            ], $this->successStatus);
        });
    }

    /**
     * Why the players sent can't be the match's, or null when they can.
     *
     * @param  Collection<int, array<string, mixed>>  $players  each with its team and user
     */
    private function problemWith(Fixture $fixture, Collection $players, string $scoreName): ?string
    {
        if ($players->duplicates(fn (array $player): string => $player['team_id'].'-'.$player['user_id'])->isNotEmpty()) {
            return self::REPEATED_MESSAGE;
        }

        foreach ([[$fixture->homeTeam, $fixture->home_score], [$fixture->awayTeam, $fixture->away_score]] as [$team, $score]) {
            $its = $players->where('team_id', $team->id);

            // Its players now, and the ones noted before who have left since.
            $known = $team->members()->pluck('user_id')
                ->merge($fixture->players()->where('team_id', $team->id)->pluck('user_id'));

            if ($its->pluck('user_id')->map(fn (mixed $id): int => (int) $id)->diff($known)->isNotEmpty()) {
                return self::NOT_A_PLAYER_MESSAGE;
            }

            if ($its->sum(fn (array $player): int => (int) ($player['scores'] ?? 0)) > $score) {
                return sprintf(self::TOO_MANY_MESSAGE, $team->team_name, $score, $scoreName);
            }
        }

        return null;
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
