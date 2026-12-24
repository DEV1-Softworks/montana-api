<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

/**
 * The teams that play a tournament. Only the responsible user of its league
 * puts them in or takes them out: captains don't sign their teams up. While
 * the tournament has fixtures its teams stay as they are, because every team
 * has its place in them.
 */
class TournamentTeamController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const ADD_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede agregar equipos a sus torneos.';

    private const REMOVE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede quitar equipos de sus torneos.';

    private const HAS_FIXTURES_MESSAGE = 'El torneo ya tiene partidos. Elimínalos para poder agregar o quitar equipos.';

    private const TEAM_GONE_MESSAGE = 'Ese equipo ya no existe.';

    private const OTHER_SPORT_MESSAGE = 'Ese equipo juega %s y este torneo es de %s.';

    private const OTHER_BRANCH_MESSAGE = 'Ese equipo es de la rama %s y este torneo es de la rama %s.';

    /**
     * The tournament's teams, by name, each with its group (group_number,
     * null while it has none). Deleted teams are left out.
     */
    public function getTeams(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $tournament->teamsWithGroups()], $this->successStatus);
    }

    /**
     * Adding a team that is already in succeeds without changing anything,
     * so adding it from two phones never shows an error. A team only gets
     * into a tournament of the sport it plays, and of its branch when both
     * say theirs. It starts without a group.
     */
    public function addTeam(int $id, Request $request): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::ADD_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), [
            'team_id' => 'required|integer|exists:teams,id,deleted_at,NULL',
        ], [
            // Added without signal, and deleted by its captain before it was sent.
            'team_id.exists' => self::TEAM_GONE_MESSAGE,
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        // Why it couldn't be added, or null.
        $problem = $tournament->whileLocked(function (Tournament $tournament) use ($request): ?string {
            $entry = ['team_id' => $request->integer('team_id')];

            if ($tournament->teamEntries()->where($entry)->exists()) {
                return null;
            }

            if ($tournament->fixtures()->exists()) {
                return self::HAS_FIXTURES_MESSAGE;
            }

            // Locked, so its sport can't change just as it gets in. One
            // deleted since the check above plays no sport here.
            $team = Team::lockForUpdate()->find($entry['team_id']);

            if ($team?->sport !== $tournament->sport) {
                return null === $team
                    ? self::TEAM_GONE_MESSAGE
                    : sprintf(self::OTHER_SPORT_MESSAGE, $team->sport->label(), $tournament->sport->label());
            }

            if (null !== $team->branch && null !== $tournament->branch && $team->branch !== $tournament->branch) {
                return sprintf(self::OTHER_BRANCH_MESSAGE, $team->branch->label(), $tournament->branch->label());
            }

            $tournament->teamEntries()->create($entry);

            return null;
        });

        if (null !== $problem) {
            return response()->json(['success' => false, 'message' => $problem], $this->conflictStatus);
        }

        return response()->json(['success' => true, 'message' => 'Equipo agregado al torneo correctamente.'], $this->successStatus);
    }

    /**
     * Removing a team that isn't in succeeds without changing anything:
     * what the caller asked for already holds.
     */
    public function removeTeam(int $id, int $teamId): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::REMOVE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        // How many were removed, or null when the team has to stay.
        $removed = $tournament->whileLocked(function (Tournament $tournament) use ($teamId): ?int {
            $entry = $tournament->teamEntries()->where('team_id', $teamId);

            return $entry->exists() && $tournament->fixtures()->exists() ? null : $entry->delete();
        });

        if (null === $removed) {
            return response()->json(['success' => false, 'message' => self::HAS_FIXTURES_MESSAGE], $this->conflictStatus);
        }

        return response()->json([
            'success' => true,
            'message' => $removed > 0 ? 'Equipo quitado del torneo correctamente.' : 'El equipo no estaba en el torneo.',
        ], $this->successStatus);
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
