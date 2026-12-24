<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use App\Support\GroupDraw;
use App\Support\RoundRobin;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

/**
 * A tournament's schedule. The app makes it, from the tournament's teams,
 * format and start date; the responsible user of its league asks for it,
 * sets each match's day, time and field, postpones the ones that won't be
 * played on theirs, and may delete it to start over.
 */
class FixtureController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const FIXTURE_NOT_FOUND_MESSAGE = 'Partido no encontrado.';

    private const GENERATE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede crear los partidos de sus torneos.';

    private const UPDATE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede modificar los partidos de sus torneos.';

    private const DELETE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede eliminar los partidos de sus torneos.';

    private const INCOMPLETE_TOURNAMENT_MESSAGE = 'Elige la fecha de inicio y el formato del torneo antes de crear los partidos.';

    private const TOO_FEW_TEAMS_MESSAGE = 'El torneo necesita al menos dos equipos para crear los partidos.';

    /** With how many teams, and for how many groups. */
    private const TOO_FEW_TEAMS_FOR_GROUPS_MESSAGE = 'El torneo necesita al menos %d equipos para jugarse en %d grupos: dos por grupo.';

    /** With the name of a group that is short of teams. */
    private const TOO_FEW_TEAMS_IN_A_GROUP_MESSAGE = 'Cada grupo necesita al menos dos equipos. Mueve un equipo al %s.';

    private const HAS_RESULT_MESSAGE = 'El partido ya tiene resultado. Quítalo para poder posponerlo.';

    private const HAS_RESULTS_MESSAGE = 'Ya hay resultados registrados. Quítalos para poder eliminar los partidos.';

    /** Fixtures saved per query: databases limit how many values one takes. */
    private const CHUNK = 500;

    /**
     * Every match, round by round, for anyone signed in.
     */
    public function getFixtures(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $tournament->schedule()->get()], $this->successStatus);
    }

    /**
     * Makes the whole schedule, one round a week from the start date, and
     * returns it. Who plays whom, and when, is drawn at random. When there
     * is a schedule already it stays as it is, so asking from two phones
     * never shows an error, or undoes a match someone has since moved.
     *
     * In a tournament with groups each team plays the others of its own,
     * and every group plays its rounds on the same days. The teams that
     * have no group by then are drawn into one first.
     */
    public function generateFixtures(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::GENERATE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $problem = $tournament->whileLocked($this->makeSchedule(...));

        if (null !== $problem) {
            return response()->json(['success' => false, 'message' => $problem], $this->conflictStatus);
        }

        return response()->json([
            'success' => true,
            'message' => 'Partidos creados correctamente.',
            'data' => $tournament->schedule()->get(),
        ], $this->successStatus);
    }

    /**
     * Changes when and where a match is played. A time or field left out is
     * cleared: they may not be known yet. Returns the match, which says
     * whether the change moved it (see Fixture::noteMove). A postponed match
     * is no longer postponed.
     */
    public function updateFixture(int $id, int $fixtureId, Request $request): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::UPDATE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $fixture = $tournament->fixtures()->find($fixtureId);

        if (null === $fixture) {
            return response()->json(['success' => false, 'message' => self::FIXTURE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $validator = Validator::make($request->all(), [
            'match_date' => 'required|date_format:Y-m-d',
            'match_time' => 'nullable|date_format:H:i',
            'field_name' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $fixture->fill(['match_time' => null, 'field_name' => null, ...$validator->validated()]);
        $fixture->noteMove();
        $fixture->save();

        return response()->json([
            'success' => true,
            'message' => 'Partido actualizado correctamente.',
            'data' => $tournament->schedule()->find($fixture->id),
        ], $this->successStatus);
    }

    /**
     * Leaves a match waiting for a new day, e.g. when it rains, for its
     * teams to be told. It keeps the day it had until updateFixture gives
     * it one again. A match with a result was played: it can't be
     * postponed. Postponing one that already is succeeds, and changes
     * nothing. Returns the match.
     */
    public function postponeFixture(int $id, int $fixtureId): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::UPDATE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        // Locked, as results are recorded: so one can't come in from
        // another phone just as the match is postponed.
        return $tournament->whileLocked(function (Tournament $tournament) use ($fixtureId): JsonResponse {
            $fixture = $tournament->fixtures()->find($fixtureId);

            if (null === $fixture) {
                return response()->json(['success' => false, 'message' => self::FIXTURE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
            }

            if (null !== $fixture->home_score) {
                return response()->json(['success' => false, 'message' => self::HAS_RESULT_MESSAGE], $this->conflictStatus);
            }

            $fixture->postpone();
            $fixture->save();

            return response()->json([
                'success' => true,
                'message' => 'Partido pospuesto correctamente.',
                'data' => $tournament->schedule()->find($fixture->id),
            ], $this->successStatus);
        });
    }

    /**
     * Deletes the whole schedule, to change the teams or make it again. One
     * with results stays: they would be lost with it.
     * Deleting one that isn't there succeeds: what the caller asked for
     * already holds.
     */
    public function deleteFixtures(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::DELETE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $isGone = $tournament->whileLocked(function (Tournament $tournament): bool {
            if ($tournament->fixtures()->withResult()->exists()) {
                return false;
            }

            $tournament->fixtures()->delete();

            return true;
        });

        if (! $isGone) {
            return response()->json(['success' => false, 'message' => self::HAS_RESULTS_MESSAGE], $this->conflictStatus);
        }

        return response()->json(['success' => true, 'message' => 'Partidos eliminados correctamente.'], $this->successStatus);
    }

    /**
     * Saves the tournament's schedule, unless it has one. Returns why it
     * couldn't, or null.
     */
    private function makeSchedule(Tournament $tournament): ?string
    {
        if ($tournament->fixtures()->exists()) {
            return null;
        }

        if (null === $tournament->start_date || null === $tournament->format) {
            return self::INCOMPLETE_TOURNAMENT_MESSAGE;
        }

        // Deleted teams are left out, as they are from the tournament's list.
        $teams = Team::whereIn('id', $tournament->teamEntries()->select('team_id'))->pluck('id');

        if ($teams->count() < 2) {
            return self::TOO_FEW_TEAMS_MESSAGE;
        }

        // One group with every team and no number, unless it has groups.
        $groups = [null => $teams->all()];

        if ($tournament->hasGroups()) {
            $groups = $this->groups($tournament, $teams->all());

            if (is_string($groups)) {
                return $groups;
            }
        }

        $fixtures = [];
        $now = now();

        foreach ($groups as $group => $members) {
            shuffle($members);

            foreach (RoundRobin::rounds($members, $tournament->format) as $index => $pairs) {
                $date = $tournament->start_date->copy()->addWeeks($index)->toDateString();

                foreach ($pairs as [$home, $away]) {
                    $fixtures[] = [
                        'tournament_id' => $tournament->id,
                        'round' => $index + 1,
                        'group_number' => '' === $group ? null : $group,
                        'home_team_id' => $home,
                        'away_team_id' => $away,
                        'match_date' => $date,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ];
                }
            }
        }

        foreach (array_chunk($fixtures, self::CHUNK) as $chunk) {
            Fixture::insert($chunk);
        }

        return null;
    }

    /**
     * The teams of each group, by its number, once the ones without a
     * group are drawn into one; that draw is saved. Or why the groups
     * can't be played, as a message, and then nothing is saved.
     *
     * @param  list<int>  $teams  the ones that still exist
     * @return array<int, list<int>>|string
     */
    private function groups(Tournament $tournament, array $teams): array|string
    {
        if (count($teams) < 2 * $tournament->group_count) {
            return sprintf(self::TOO_FEW_TEAMS_FOR_GROUPS_MESSAGE, 2 * $tournament->group_count, $tournament->group_count);
        }

        $groups = array_fill(1, $tournament->group_count, []);
        $unplaced = [];

        foreach ($tournament->teamEntries()->whereIn('team_id', $teams)->pluck('group_number', 'team_id') as $team => $number) {
            $group = $tournament->groupOf($number);

            if (null === $group) {
                $unplaced[] = $team;
            } else {
                $groups[$group][] = $team;
            }
        }

        $drawn = GroupDraw::deal($unplaced, array_map(count(...), $groups));

        foreach ($drawn as $team => $group) {
            $groups[$group][] = $team;
        }

        foreach ($groups as $group => $members) {
            if (count($members) < 2) {
                return sprintf(self::TOO_FEW_TEAMS_IN_A_GROUP_MESSAGE, Tournament::groupName($group));
            }
        }

        foreach ($drawn as $team => $group) {
            $tournament->teamEntries()->where('team_id', $team)->update(['group_number' => $group]);
        }

        return $groups;
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
