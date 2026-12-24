<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\TeamInvitation;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

/**
 * How someone gets to play on a team: its captain invites them, and they
 * join once they accept. Nobody is put on a team without their say.
 *
 * An invitation is known by its team and its player: there is one at most
 * for the two of them. So the captain takes back "the invitation of this
 * player", and the player answers "the invitation of this team".
 */
class TeamInvitationController extends Controller
{
    private const TEAM_NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    private const NOT_CAPTAIN_MESSAGE = 'Solo el capitán puede invitar jugadores al equipo.';

    private const GONE_MESSAGE = 'La invitación ya no está disponible.';

    /**
     * The team's invitations still waiting for an answer, with each
     * player's names. Only its captain sees them.
     */
    public function getTeamInvitations(int $id): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::TEAM_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $team->isCaptainedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $invitations = $team->invitations()
            ->with('user.profile')
            ->orderBy('id')
            ->get()
            ->map(fn (TeamInvitation $invitation): array => self::forCaptain($invitation));

        return response()->json(['success' => true, 'data' => $invitations], $this->successStatus);
    }

    /**
     * The captain invites someone to play on the team. Asked twice, it is
     * still one invitation. Someone who already plays on it is left as
     * they are, and a captain who invites themselves joins at once: asking
     * is their answer.
     */
    public function invite(int $id, Request $request): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::TEAM_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        $captain = $this->user();

        if (! $team->isCaptainedBy($captain)) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $validator = Validator::make($request->all(), [
            'user_id' => 'required|integer|exists:users,id',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $playerId = $request->integer('user_id');

        if ($playerId === $captain->id) {
            $team->members()->firstOrCreate(['user_id' => $playerId]);

            return response()->json(['success' => true, 'message' => 'Ya juegas en el equipo.', 'data' => null], $this->successStatus);
        }

        if ($team->members()->where('user_id', $playerId)->exists()) {
            return response()->json(['success' => true, 'message' => 'Ya juega en el equipo.', 'data' => null], $this->successStatus);
        }

        try {
            $invitation = $team->invitations()->firstOrCreate(['user_id' => $playerId]);
        } catch (UniqueConstraintViolationException) {
            // Sent twice at the same time: the other one made it.
            $invitation = $team->invitations()->where('user_id', $playerId)->firstOrFail();
        }

        return response()->json([
            'success' => true,
            'message' => 'Invitación enviada. Se unirá al equipo cuando la acepte.',
            'data' => self::forCaptain($invitation->load('user.profile')),
        ], $this->successStatus);
    }

    /**
     * The captain takes an invitation back. When there is none, because
     * the player answered it or it was taken back before, nothing changes
     * and it is not an error: what was asked already holds.
     */
    public function cancel(int $id, int $userId): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::TEAM_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $team->isCaptainedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $cancelled = $team->invitations()->where('user_id', $userId)->delete();

        return response()->json([
            'success' => true,
            'message' => $cancelled > 0 ? 'Invitación cancelada.' : 'No había una invitación pendiente.',
        ], $this->successStatus);
    }

    /**
     * The invitations the signed-in user has to answer, the newest first,
     * each with its team and who captains it. A deleted team's are gone
     * with it.
     */
    public function getUserInvitations(): JsonResponse
    {
        $invitations = TeamInvitation::query()
            ->where('user_id', $this->user()->id)
            ->whereHas('team')
            ->with('team.captain.profile')
            ->orderByDesc('id')
            ->get()
            ->map(fn (TeamInvitation $invitation): array => [
                'id' => $invitation->id,
                'team_id' => $invitation->team_id,
                'created_at' => $invitation->created_at,
                'team' => $invitation->team->only(['id', 'team_name', 'sport', 'branch', 'team_logo', 'foundation_date']),
                // Names only, as teammates see each other.
                'captain' => $invitation->team->captain?->toPublicArray(),
            ]);

        return response()->json(['success' => true, 'data' => $invitations], $this->successStatus);
    }

    /**
     * The signed-in user accepts a team's invitation, and plays on it from
     * then on. Accepting again, from another phone, is not an error.
     */
    public function accept(int $teamId): JsonResponse
    {
        $user = $this->user();

        $team = DB::transaction(function () use ($teamId, $user): ?Team {
            $team = Team::find($teamId);
            $invitation = $team?->invitations()->where('user_id', $user->id)->lockForUpdate()->first();

            if (null === $team || (null === $invitation && ! $team->hasMember($user))) {
                return null;
            }

            $team->members()->firstOrCreate(['user_id' => $user->id]);
            $invitation?->delete();

            return $team;
        });

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::GONE_MESSAGE], $this->notFoundStatus);
        }

        return response()->json([
            'success' => true,
            'message' => "Ya juegas en {$team->team_name}.",
            'data' => $team,
        ], $this->successStatus);
    }

    /**
     * The signed-in user turns a team's invitation down. The captain is
     * not told: the invitation just stops waiting. With none to turn down
     * nothing changes, and it is not an error.
     */
    public function decline(int $teamId): JsonResponse
    {
        TeamInvitation::query()->where(['team_id' => $teamId, 'user_id' => $this->user()->id])->delete();

        return response()->json(['success' => true, 'message' => 'Invitación rechazada.'], $this->successStatus);
    }

    /**
     * An invitation as its team's captain sees it: with the player's
     * names, never their email or other details.
     *
     * @return array<string, mixed>
     */
    private static function forCaptain(TeamInvitation $invitation): array
    {
        return [
            'id' => $invitation->id,
            'team_id' => $invitation->team_id,
            'user_id' => $invitation->user_id,
            'created_at' => $invitation->created_at,
            'user' => $invitation->user->toPublicArray(),
        ];
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
