<?php

namespace App\Http\Controllers\Api\V1\Tournaments;

use App\Http\Controllers\Controller;
use App\Models\Tournament;
use App\Models\User;
use App\Support\Suspensions;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;

/**
 * A tournament's public link. The responsible user of its league may share
 * the tournament: from then on, whoever has the link sees its matches,
 * results and table without an account, until the link is turned off.
 * Of its players, only who is suspended is shown that way, by name: no
 * scorers, no cards, and nothing that says who they are in the app. And
 * not even that when the responsible user would rather not name them.
 */
class PublicLinkController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'Torneo no encontrado.';

    private const NOT_RESPONSIBLE_MESSAGE = 'Solo el responsable de la liga puede compartir sus torneos.';

    private const NOT_RESPONSIBLE_FOR_SUSPENDED_MESSAGE = 'Solo el responsable de la liga puede cambiar lo que muestra el enlace público.';

    private const NO_CARDS_MESSAGE = 'En este deporte no hay suspensiones por tarjetas.';

    /** What anyone may know of a shared tournament. */
    private const PUBLIC_FIELDS = ['tournament_name', 'sport', 'branch', 'description', 'rules_url', 'start_date', 'format', 'group_count', 'yellow_card_limit', 'public_suspensions'];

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
     * Has the public link name the players who are suspended, as it does
     * unless it was told not to.
     */
    public function showSuspended(int $id): JsonResponse
    {
        return $this->setPublicSuspensions($id, true, 'El enlace público muestra a los jugadores suspendidos.');
    }

    /**
     * Keeps the suspended players' names off the public link, for whoever
     * opens it from then on. The ones signed in see them as before.
     */
    public function hideSuspended(int $id): JsonResponse
    {
        return $this->setPublicSuspensions($id, false, 'El enlace público ya no muestra a los jugadores suspendidos.');
    }

    /**
     * Up to the league's responsible user, whether the tournament is shared
     * yet or not, so it can be settled before anyone has the link. Only in
     * a sport with cards: no other has anyone to name.
     */
    private function setPublicSuspensions(int $id, bool $shown, string $message): JsonResponse
    {
        $tournament = Tournament::findActive($id);

        if (null === $tournament) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        if (! $tournament->league->isManagedBy($this->user())) {
            return response()->json(['success' => false, 'message' => self::NOT_RESPONSIBLE_FOR_SUSPENDED_MESSAGE], $this->forbiddenStatus);
        }

        if (! $tournament->sport->hasCards()) {
            return response()->json(['success' => false, 'message' => self::NO_CARDS_MESSAGE], $this->conflictStatus);
        }

        $tournament->public_suspensions = $shown;
        $tournament->save();

        return response()->json(['success' => true, 'message' => $message], $this->successStatus);
    }

    /**
     * A shared tournament, for anyone: what it is, its matches, its table
     * and who misses their team's next match, in one answer, since phones
     * open it on a weak signal. A token nobody shared, or one that was
     * turned off, is answered like a tournament that doesn't exist.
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
                    // Which day it is at the field: a match that moved is news until its day passes there.
                    'timezone' => $tournament->league->timezone,
                ],
                // Without whether its players were noted: that isn't public.
                'fixtures' => $tournament->schedule()->get()->makeHidden('has_stats'),
                'standings' => $tournament->standings(),
                // By name alone, as a league posts them at the field. Always
                // empty in the sports without cards, and when the tournament
                // keeps them to itself (public_suspensions says which).
                'suspended' => $tournament->public_suspensions ? array_map(fn (array $row): array => [
                    ...$row,
                    'player' => ['name' => self::publicName($row['player'])],
                ], Suspensions::of($tournament)->pending()) : [],
            ],
        ], $this->successStatus);
    }

    /**
     * What anyone may know of a suspended player: the one name the app
     * shows for them. Their full name once they have a profile, and until
     * then their account's, which isn't sent along with the other.
     *
     * @param  array{name: string, first_name: ?string, last_name: ?string}  $player
     */
    private static function publicName(array $player): string
    {
        $fullName = implode(' ', array_filter(array_map(fn (?string $part): string => trim((string) $part), [$player['first_name'], $player['last_name']]), fn (string $part): bool => '' !== $part));

        return '' !== $fullName ? $fullName : $player['name'];
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
