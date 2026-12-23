<?php

namespace App\Http\Controllers\Api\V1\Teams;

use App\Http\Controllers\Controller;
use App\Models\Team;
use App\Models\User;
use App\Support\TeamCalendar;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

/**
 * A team's calendar: its matches at an address that a phone's calendar
 * subscribes to, so they show there, and move there when they move.
 * Calendars can't sign in, so the address ends in a token and whoever has
 * it reads the matches. The captain turns it on and off; while it is on,
 * the team's own people are told the address (see TeamsController).
 */
class TeamCalendarController extends Controller
{
    private const NOT_FOUND_MESSAGE = 'No se encontró el equipo.';

    private const CALENDAR_NOT_FOUND_MESSAGE = 'Calendario no encontrado.';

    private const NOT_CAPTAIN_MESSAGE = 'Solo el capitán puede activar o desactivar el calendario del equipo.';

    /**
     * Turns the calendar on, and returns the team with its token. One that
     * is on already keeps its address, so asking twice, or from two phones,
     * never breaks the one people already added.
     */
    public function createLink(int $id): JsonResponse
    {
        return $this->change($id, 'Calendario activado correctamente.', function (Team $team): void {
            $team->calendar_token ??= Team::newCalendarToken();
        });
    }

    /**
     * Turns the calendar off, for everyone who added it and for good:
     * turning it on again makes a new address. It succeeds when it was off.
     */
    public function deleteLink(int $id): JsonResponse
    {
        return $this->change($id, 'Calendario desactivado correctamente.', function (Team $team): void {
            $team->calendar_token = null;
        });
    }

    /**
     * Only the captain's to change. Locked, so two phones turning it on at
     * once end up with the same address.
     *
     * @param  callable(Team): void  $change
     */
    private function change(int $id, string $message, callable $change): JsonResponse
    {
        $team = Team::find($id);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        if (! $team->isCaptainedBy($user)) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        $changed = DB::transaction(function () use ($team, $user, $change): ?Team {
            $team = Team::lockForUpdate()->find($team->id);

            // Deleted or handed over in the meantime.
            if (null === $team || ! $team->isCaptainedBy($user)) {
                return null;
            }

            $change($team);
            $team->save();

            return $team;
        });

        if (null === $changed) {
            return response()->json(['success' => false, 'message' => self::NOT_CAPTAIN_MESSAGE], $this->forbiddenStatus);
        }

        return response()->json([
            'success' => true,
            'message' => $message,
            'data' => $changed->makeVisible('calendar_token'),
        ], $this->successStatus);
    }

    /**
     * The team's matches as a calendar, for whoever has its address. A
     * token no team has, or one that was turned off, is answered like a
     * calendar that doesn't exist, and so is a team that was deleted.
     */
    public function showCalendar(string $token): JsonResponse|Response
    {
        $team = Team::findByCalendarToken($token);

        if (null === $team) {
            return response()->json(['success' => false, 'message' => self::CALENDAR_NOT_FOUND_MESSAGE], $this->notFoundStatus);
        }

        return response(TeamCalendar::of($team), $this->successStatus, [
            'Content-Type' => 'text/calendar; charset=utf-8',
            'Content-Disposition' => 'inline; filename="montana-equipo.ics"',
            // The address is a secret: nothing on the way keeps a copy, and
            // calendars always get the matches as they are now.
            'Cache-Control' => 'private, no-cache',
            'X-Robots-Tag' => 'noindex',
        ]);
    }
}
