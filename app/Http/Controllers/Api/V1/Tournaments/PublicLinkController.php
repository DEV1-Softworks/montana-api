<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Tournament;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;

/**
 * A tournament's public link. The responsible user of its league may share
 * the tournament: from then on, whoever has the link sees its matches,
 * results and table without an account, until the link is turned off.
 * Nothing of its players is shown that way.
 */
class PublicLinkController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede compartir sus torneos.';

    /** What anyone may know of a shared tournament. */
    private const PUBLIC_FIELDS = ['tournament_name', 'sport', 'description', 'rules_url', 'start_date', 'format'];

    /**
     * Shares the tournament, and returns it with its token. One that is
     * shared already keeps its link, so asking twice, or from two phones,
     * never breaks the one people already have.
     */
    public function createLink(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $shared = $tournament->whileLocked(function (Tournament $tournament): Tournament {
            if (null === $tournament->public_token) {
                $tournament->public_token = Tournament::newPublicToken();
                $tournament->save();
            }

            return $tournament;
        });

        return response()->json([
            'success' => true,
            'message' => 'Enlace público activado correctamente.',
            'data' => $shared,
        ], $this->successStatus);
    }

    /**
     * Turns the link off, for everyone who has it and for good: sharing
     * the tournament again makes a new one. It succeeds when there was none.
     */
    public function deleteLink(int $id): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::NOT_RESPONSIBLE_MESSAGE], $this->forbiddenStatus);
        }

        $tournament->whileLocked(function (Tournament $tournament): void {
            $tournament->public_token = null;
            $tournament->save();
        });

        return response()->json(['success' => true, 'message' => 'Enlace público desactivado correctamente.'], $this->successStatus);
    }

    /**
     * A shared tournament, for anyone: what it is, its matches and its
     * table, in one answer, since phones open it on a weak signal. A token
     * nobody shared, or one that was turned off, is answered like a
     * tournament that doesn't exist.
     */
    public function showTournament(string $token): JsonResponse
    {
        $tournament = Tournament::findShared($token);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'tournament' => [
                    ...Arr::only($tournament->toArray(), self::PUBLIC_FIELDS),
                    'league_name' => $tournament->league->league_name,
                ],
                // Without whether its players were noted: that isn't public.
                'fixtures' => $tournament->schedule()->get()->makeHidden('has_stats'),
                'standings' => $tournament->standings(),
            ],
        ], $this->successStatus);
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
