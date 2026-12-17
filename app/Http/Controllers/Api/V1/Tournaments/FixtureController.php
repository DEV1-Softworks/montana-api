<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Fixture;
use App\Models\Team;
use App\Models\Tournament;
use App\Models\User;
use App\Support\RoundRobin;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;

/**
 * A tournament's schedule. The app makes it, from the tournament's teams,
 * format and start date; the responsible user of its league asks for it,
 * sets each match's day, time and field, and may delete it to start over.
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

        return response()->json(['success' => true, 'data' => $this->schedule($tournament)], $this->successStatus);
    }

    /**
     * Makes the whole schedule, one round a week from the start date, and
     * returns it. Who plays whom, and when, is drawn at random. When there
     * is a schedule already it stays as it is, so asking from two phones
     * never shows an error, or undoes a match someone has since moved.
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
            'data' => $this->schedule($tournament),
        ], $this->successStatus);
    }

    /**
     * Changes when and where a match is played. A time or field left out is
     * cleared: they may not be known yet.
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

        $fixture->update(['match_time' => null, 'field_name' => null, ...$validator->validated()]);

        return response()->json(['success' => true, 'message' => 'Partido actualizado correctamente.'], $this->successStatus);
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

        $fixtures = [];
        $now = now();

        foreach (RoundRobin::rounds(array_values($teams->shuffle()->all()), $tournament->format) as $index => $pairs) {
            $date = $tournament->start_date->copy()->addWeeks($index)->toDateString();

            foreach ($pairs as [$home, $away]) {
                $fixtures[] = [
                    'tournament_id' => $tournament->id,
                    'round' => $index + 1,
                    'home_team_id' => $home,
                    'away_team_id' => $away,
                    'match_date' => $date,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }
        }

        foreach (array_chunk($fixtures, self::CHUNK) as $chunk) {
            Fixture::insert($chunk);
        }

        return null;
    }

    /**
     * The matches of each round in the order they are played. The ones
     * without a time come last in their day.
     *
     * @return Collection<int, Fixture>
     */
    private function schedule(Tournament $tournament): Collection
    {
        return $tournament->fixtures()
            ->with(['homeTeam:id,team_name', 'awayTeam:id,team_name'])
            ->orderBy('round')
            ->orderBy('match_date')
            ->orderByRaw('match_time is null')
            ->orderBy('match_time')
            ->orderBy('id')
            ->get();
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
