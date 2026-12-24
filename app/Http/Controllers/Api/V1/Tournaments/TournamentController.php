<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Enums\Branch;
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
        'group_count' => ['El torneo ya tiene partidos. Elimínalos para poder cambiar el número de grupos.'],
    ];

    /** Why the sport can't change while the tournament has teams: it is theirs. */
    private const FIXED_BY_TEAMS_ERRORS = [
        'sport' => ['El torneo ya tiene equipos. Quítalos para poder cambiar el deporte.'],
    ];

    private const HAS_TEAMS_OF_ANOTHER_BRANCH_MESSAGE = 'El torneo ya tiene equipos de otra rama. Quítalos para poder cambiar la rama.';

    /** With the sport and the branch, as each calls itself. */
    private const NO_SUCH_BRANCH_MESSAGE = 'En %s no hay rama %s.';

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

        $tournament = new Tournament([...$validator->validated(), 'league_id' => $league->id]);
        $errors = self::branchErrors($tournament);

        if ([] !== $errors) {
            return response()->json(['success' => false, 'error' => $errors], $this->badRequestStatus);
        }

        $tournament->save();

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
     * its sport while it has teams, and it can't take a branch other than
     * theirs. The yellow cards that suspend a player, the branch and the
     * number of groups stay as they are when the request doesn't say:
     * changes made before there was such a thing may still be on their way
     * from a phone. With fewer groups, the teams in the ones that go are
     * left without one.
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
                // Also the branch it had, when its new sport doesn't have it.
                ...self::branchErrors($tournament),
            ];

            if (! isset($errors['branch']) && isset($changed['branch']) && $tournament->hasTeamsOfAnotherBranch()) {
                $errors['branch'] = [self::HAS_TEAMS_OF_ANOTHER_BRANCH_MESSAGE];
            }

            if ([] !== $errors) {
                return $errors;
            }

            $tournament->save();

            if (isset($changed['group_count'])) {
                $tournament->teamEntries()
                    ->when($tournament->hasGroups(), fn ($entries) => $entries->where('group_number', '>', $tournament->group_count))
                    ->update(['group_number' => null]);
            }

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
     * cards has none whatever is sent (see Tournament::booted). The branch
     * and the number of groups are optional too.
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
            'branch' => ['sometimes', 'bail', 'integer', Rule::enum(Branch::class)],
            'group_count' => 'sometimes|bail|integer|between:1,'.Tournament::MAX_GROUPS,
            'yellow_card_limit' => 'nullable|integer|between:2,10',
        ];
    }

    /**
     * Why a tournament can't be of the branch it has in its sport, as
     * validation errors, or none.
     *
     * @return array<string, list<string>>
     */
    private static function branchErrors(Tournament $tournament): array
    {
        return null === $tournament->branch || in_array($tournament->branch, $tournament->sport->branches(), true)
            ? []
            : ['branch' => [sprintf(self::NO_SUCH_BRANCH_MESSAGE, $tournament->sport->label(), $tournament->branch->label())]];
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
