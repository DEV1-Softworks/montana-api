<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Enums\Branch;
use App\Enums\Sport;
use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class TeamsController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    private const NOT_CAPTAIN_MESSAGE = 'Acceso denegado. No eres el capitán del equipo o un administrador.';

    /**
     * What a team needs, on create and update. Text fits its column, and
     * the logo is an https link, so it can't be a `javascript:` one.
     */
    private const TEAM_RULES = [
        'team_name' => 'required|string|max:255',
        'foundation_date' => 'required|date',
        'team_logo' => 'nullable|string|max:255|url:https',
        'brochure' => 'nullable|string|max:255',
    ];

    private const HAND_OVER_NOT_CAPTAIN_MESSAGE = 'Solo el capitán puede ceder el equipo.';

    private const IN_A_TOURNAMENT_MESSAGE = 'El equipo ya está en un torneo. Mientras lo esté no puede cambiar de deporte.';

    private const IN_A_TOURNAMENT_OF_ANOTHER_BRANCH_MESSAGE = 'El equipo ya está en un torneo de otra rama. Mientras lo esté no puede cambiar de rama.';

    /** With the sport and the branch, as each calls itself. */
    private const NO_SUCH_BRANCH_MESSAGE = 'En %s no hay rama %s.';

    /**
     * The branch is optional: a team keeps the one it has, or none, when
     * the request doesn't say, since changes made before there was such a
     * thing may still be on their way from a phone.
     *
     * @return array<string, string|list<mixed>>
     */
    private function rules(): array
    {
        return [
            ...self::TEAM_RULES,
            'sport' => ['bail', 'required', 'integer', Rule::enum(Sport::class)],
            'branch' => ['sometimes', 'bail', 'integer', Rule::enum(Branch::class)],
        ];
    }

    /**
     * Why a team can't be of that branch in that sport, as validation
     * errors, or none.
     *
     * @return array<string, list<string>>
     */
    private static function branchErrors(Sport $sport, ?Branch $branch): array
    {
        return null === $branch || in_array($branch, $sport->branches(), true)
            ? []
            : ['branch' => [sprintf(self::NO_SUCH_BRANCH_MESSAGE, $sport->label(), $branch->label())]];
    }

    /**
     * Creates a team captained by the signed-in user, and returns it as
     * GET /teams/{id} would, so clients learn its id.
     */
    public function createTeam(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $errors = self::branchErrors($request->enum('sport', Sport::class), $request->enum('branch', Branch::class));

        if ([] !== $errors) {
            return response()->json(['success' => false, 'error' => $errors], $this->badRequestStatus);
        }

        // Workflow for uploading pictures

        $team = Team::create([
            ...$request->only(['team_name', 'sport', 'branch', 'team_logo', 'foundation_date', 'brochure']),
            'captain_user_id' => Auth::id(),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Equipo creado correctamente.',
            // Read back, so values come out as the database keeps them
            // (e.g. the foundation date with its time). With its calendar's
            // token, which its captain is told: none yet.
            'data' => $team->refresh()->makeVisible('calendar_token'),
        ], $this->successStatus);
    }

    public function getTeamsByUser(): JsonResponse
    {
        $teams = Team::where('captain_user_id', Auth::id())->get();

        return response()->json(['success' => true, 'data' => $teams], $this->successStatus);
    }

    /**
     * The teams the signed-in user plays on (GET /teams lists the ones they
     * captain). Teams they were dropped from, or that were deleted, are left
     * out.
     */
    public function getTeamsPlayedByUser(): JsonResponse
    {
        $teams = Team::whereHas('members', fn ($members) => $members->where('user_id', Auth::id()))
            ->orderBy('team_name')
            ->get();

        return response()->json(['success' => true, 'data' => $teams], $this->successStatus);
    }

    /**
     * The teams captained by whoever has this exact email, by name, so a
     * league's responsible user can find the one to put in a tournament.
     */
    public function lookupTeams(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'email' => 'required|string|email',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $captain = User::findByEmail($request->string('email')->value());

        if (null === $captain) {
            return response()->json(['success' => false, 'message' => 'No encontramos a nadie con ese correo.'], $this->notFoundStatus);
        }

        $teams = $captain->captainedTeams()->orderBy('team_name')->orderBy('id')->get();

        return response()->json(['success' => true, 'data' => $teams], $this->successStatus);
    }

    /**
     * A team, for anyone signed in. Its captain and its players are also
     * told its calendar's token (calendar_token, null while it is off),
     * which is theirs to add to their phones.
     */
    public function getTeamById(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if ($team->isCaptainedOrPlayedBy($user)) {
            $team->makeVisible('calendar_token');
        }

        return response()->json(['success' => true, 'data' => $team], $this->successStatus);
    }

    /**
     * A team in a tournament keeps its sport, which is the tournament's,
     * and can't take a branch other than the tournament's.
     */
    public function updateTeam(int $id, Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), $this->rules());

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $team->isCaptainedBy(Auth::user())) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        // Locked, so it can't be put in a tournament of the sport it is
        // leaving at that very moment (see TournamentTeamController).
        $errors = DB::transaction(function () use ($team, $request): array {
            $team = Team::lockForUpdate()->findOrFail($team->id);
            $team->fill($request->only(['team_name', 'sport', 'branch', 'foundation_date', 'brochure']));

            if ($team->isDirty('sport') && $team->isInATournament()) {
                return ['sport' => [self::IN_A_TOURNAMENT_MESSAGE]];
            }

            // Also the branch it had, when its new sport doesn't have it.
            $errors = self::branchErrors($team->sport, $team->branch);

            if ([] === $errors && $team->isDirty('branch') && $team->isInATournamentOfAnotherBranch()) {
                $errors = ['branch' => [self::IN_A_TOURNAMENT_OF_ANOTHER_BRANCH_MESSAGE]];
            }

            if ([] === $errors) {
                $team->save();
            }

            return $errors;
        });

        if ([] !== $errors) {
            return response()->json(['success' => false, 'error' => $errors], $this->badRequestStatus);
        }

        return response()->json(['success' => true, 'message' => 'Equipo actualizado correctamente.'], $this->successStatus);
    }

    /**
     * Hands the team over: one of its players becomes its captain, and
     * whoever was stops being it. Only the captain may, and only to
     * someone who plays on the team, so a team is never pushed onto a
     * stranger. Nobody's place on the team changes: the new captain goes
     * on playing, and so does the old one if they did.
     *
     * Answers with the team, which now says who captains it.
     */
    public function updateCaptain(int $id, Request $request): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if (! $team->isCaptainedBy($user)) {
            return response()->json(['success' => false, 'message' => self::HAND_OVER_NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), [
            'user_id' => 'required|integer',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $newCaptainId = $request->integer('user_id');

        if ($newCaptainId === $user->id) {
            return response()->json(['success' => false, 'error' => ['user_id' => ['Ya eres el capitán de este equipo.']]], $this->badRequestStatus);
        }

        // Locked: handed over from two phones at once, it goes to one, and
        // the other finds it is no longer theirs to give.
        $handedOver = DB::transaction(function () use ($team, $user, $newCaptainId): ?Team {
            $team = Team::lockForUpdate()->find($team->id);

            if (null === $team || ! $team->isCaptainedBy($user)) {
                return null;
            }

            // Players who were dropped, or whose account is gone, don't count.
            if (! $team->members()->where('user_id', $newCaptainId)->whereHas('user')->exists()) {
                return $team;
            }

            $team->captain_user_id = $newCaptainId;
            $team->save();

            return $team;
        });

        if (null === $handedOver) {
            return response()->json(['success' => false, 'message' => self::HAND_OVER_NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        if ($handedOver->captain_user_id !== $newCaptainId) {
            return response()->json([
                'success' => false,
                'error' => ['user_id' => ['Solo puedes ceder el equipo a alguien que juegue en él.']],
            ], $this->badRequestStatus);
        }

        return response()->json([
            'success' => true,
            'message' => 'Equipo cedido correctamente.',
            'data' => $handedOver,
        ], $this->successStatus);
    }

    public function deleteTeam(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $team->isCaptainedBy(Auth::user())) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        DB::transaction(function () use ($team): void {
            // Nobody is left with an invitation to a team that is gone.
            $team->invitations()->delete();
            $team->delete();
        });

        return response()->json(['success' => true, 'message' => 'Equipo eliminado correctamente.'], $this->successStatus);
    }
}
