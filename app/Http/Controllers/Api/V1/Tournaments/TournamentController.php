<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Enums\Sport;
use App\Enums\TournamentFormat;
use App\Http\Controllers\Controller;
use App\Models\League;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class TournamentController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const LEAGUE_NOT_FOUND_MESSAGE = 'Liga no encontrada.';

    private const CREATE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede crear torneos en ella.';

    private const UPDATE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede modificar sus torneos.';

    private const DELETE_NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede eliminar sus torneos.';

    /** Why a field can't change while the tournament has fixtures. */
    private const FIXED_BY_FIXTURES_ERRORS = [
        'start_date' => ['El torneo ya tiene partidos. Elimínalos para poder cambiar la fecha de inicio.'],
        'format' => ['El torneo ya tiene partidos. Elimínalos para poder cambiar el formato.'],
    ];

    /** Why the sport can't change while the tournament has teams: it is theirs. */
    private const FIXED_BY_TEAMS_ERRORS = [
        'sport' => ['El torneo ya tiene equipos. Quítalos para poder cambiar el deporte.'],
    ];

    /**
     * Deleting a league takes its tournaments with it: they can't be listed
     * any more, as they can't be changed (see Tournament::findActive).
     */
    public function getTournamentsByLeague(int $leagueId): JsonResponse
    {
        $league = League::find($leagueId);

        if (null === $league) {
            return response()->json(['success' => false, 'message' => self::LEAGUE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $league->tournaments], $this->successStatus);
    }

    /**
     * Creates a tournament in a league, and returns it, so clients learn
     * its id. Only the league's responsible user may; anyone else is turned
     * away before their input is even checked.
     */
    public function createTournament(int $leagueId, Request $request): JsonResponse
    {
        $league = League::find($leagueId);

        if (null === $league) {
            return response()->json(['success' => false, 'message' => self::LEAGUE_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::CREATE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $tournament = Tournament::create([...$validator->validated(), 'league_id' => $league->id]);

        return response()->json([
            'success' => true,
            'message' => 'Torneo creado correctamente.',
            // Read back, so values come out as the database keeps them.
            'data' => $tournament->refresh(),
        ], $this->successStatus);
    }

    /**
     * Only the responsible user of the tournament's league may change it,
     * and never which league it belongs to. While it has fixtures, its start
     * date and format stay too: the fixtures were made from them. So does
     * its sport while it has teams. The yellow cards that suspend a player
     * stay as they are when the request doesn't say: changes made before
     * there was such a thing may still be on their way from a phone.
     */
    public function updateTournament(int $id, Request $request): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::UPDATE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $errors = $tournament->whileLocked(function (Tournament $tournament) use ($validator): array {
            $fields = $validator->validated();
            $hadCards = $tournament->sport->hasCards();
            $tournament->fill($fields);

            // One that becomes of a sport with cards starts like a new one.
            if (! $hadCards && ! array_key_exists('yellow_card_limit', $fields)) {
                $tournament->yellow_card_limit = Tournament::DEFAULT_YELLOW_CARD_LIMIT;
            }

            $changed = $tournament->getDirty();
            $errors = [
                ...($tournament->hasTeams() ? array_intersect_key(self::FIXED_BY_TEAMS_ERRORS, $changed) : []),
                ...($tournament->fixtures()->exists() ? array_intersect_key(self::FIXED_BY_FIXTURES_ERRORS, $changed) : []),
            ];

            if ([] !== $errors) {
                return $errors;
            }

            $tournament->save();

            return [];
        });

        if ([] !== $errors) {
            return response()->json(['success' => false, 'error' => $errors], $this->badRequestStatus);
        }

        return response()->json(['success' => true, 'message' => 'Torneo actualizado correctamente.'], $this->successStatus);
    }

    /**
     * Only the responsible user of the tournament's league may delete it.
     */
    public function deleteTournament(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::DELETE_NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $tournament->delete();

        return response()->json(['success' => true, 'message' => 'Torneo eliminado correctamente.'], $this->successStatus);
    }

    /**
     * What a tournament needs, on create and update. Text fits its column,
     * and the rules are an https link, so it can't be a `javascript:` one.
     * It may have started already: leagues also bring in tournaments that
     * are under way. Its league is not up to the request body: it comes from
     * the address on create, and never changes after. The yellow cards that
     * suspend a player are optional, and null for none; a sport without
     * cards has none whatever is sent (see Tournament::booted).
     *
     * @return array<string, string|list<mixed>>
     */
    private function rules(): array
    {
        return [
            'tournament_name' => 'required|string|max:255',
            'sport' => ['bail', 'required', 'integer', Rule::enum(Sport::class)],
            'description' => 'required|string|max:255',
            'rules_url' => 'required|string|max:255|url:https',
            'start_date' => 'required|date_format:Y-m-d',
            'format' => ['required', 'integer', Rule::enum(TournamentFormat::class)],
            'yellow_card_limit' => 'nullable|integer|between:2,10',
        ];
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
