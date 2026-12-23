<?php

namespace App\Http\Controllers\Api\V1\Users;

use App\Http\Controllers\Controller;
use App\Models\FixturePlayer;
use App\Models\IdempotencyKey;
use App\Models\League;
use App\Models\Profile;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

/**
 * What the signed-in user does with their own account: choosing a new
 * password and deleting it. Both ask for the password they have, since a
 * session left open on a phone shouldn't be enough for either, and both
 * are limited by the `password-check` limiter, so they can't be used to
 * guess it.
 */
class AccountController extends Controller
{
    /**
     * Changes the password. The session that asked stays; every other one
     * ends, in case someone else had one, and so does any link to choose
     * a password that was emailed before.
     */
    public function updatePassword(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'current_password' => 'required|string',
            'password' => ['required', 'string', 'min:'.User::MIN_PASSWORD_LENGTH, 'different:current_password'],
            'c_password' => 'required|same:password',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $user = $this->user();

        if (! Hash::check($request->input('current_password'), $user->password)) {
            return response()->json([
                'success' => false,
                'error' => ['current_password' => ['La contraseña actual no es correcta.']],
            ], $this->badRequestStatus);
        }

        DB::transaction(function () use ($user, $request): void {
            $user->forceFill(['password' => $request->input('password'), 'remember_token' => Str::random(60)])->save();
            $user->tokens()->whereKeyNot($user->currentAccessToken()->getKey())->delete();
            Password::deleteToken($user);
        });

        return response()->json([
            'success' => true,
            'message' => 'Contraseña actualizada correctamente. Cerramos tu sesión en tus otros dispositivos.',
        ], $this->successStatus);
    }

    /**
     * Deletes the account for good, with everything that is the user's
     * alone: their profile, their place in the teams they play on, the
     * goals and cards noted for them, and their sessions.
     *
     * Not while they captain a team or are responsible for a league: those
     * are other people's too, and would be left with nobody to run them.
     * The answer names them, for the user to delete first.
     */
    public function deleteAccount(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'password' => 'required|string',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $user = $this->user();

        if (! Hash::check($request->input('password'), $user->password)) {
            return response()->json([
                'success' => false,
                'error' => ['password' => ['La contraseña no es correcta.']],
            ], $this->badRequestStatus);
        }

        $kept = DB::transaction(function () use ($user): ?array {
            $teams = Team::query()->where('captain_user_id', $user->id)->orderBy('team_name')->orderBy('id')->get(['id', 'team_name']);
            $leagues = League::query()->where('responsible_user_id', $user->id)->orderBy('league_name')->orderBy('id')->get(['id', 'league_name']);

            if ($teams->isNotEmpty() || $leagues->isNotEmpty()) {
                return ['teams' => $teams, 'leagues' => $leagues];
            }

            FixturePlayer::query()->where('user_id', $user->id)->delete();
            // The ones they left or were dropped from too.
            TeamMember::withTrashed()->where('user_id', $user->id)->forceDelete();
            Profile::query()->where('user_id', $user->id)->delete();
            IdempotencyKey::query()->where('user_id', $user->id)->delete();
            Password::deleteToken($user);
            $user->tokens()->delete();
            $user->delete();

            return null;
        });

        if (null !== $kept) {
            return response()->json([
                'success' => false,
                'message' => self::keptMessage($kept['teams']->isNotEmpty(), $kept['leagues']->isNotEmpty()),
                'data' => $kept,
            ], $this->conflictStatus);
        }

        return response()->json(['success' => true, 'message' => 'Tu cuenta fue eliminada.'], $this->successStatus);
    }

    /** Why the account stays, by what the user still runs. */
    private static function keptMessage(bool $teams, bool $leagues): string
    {
        $first = match (true) {
            $teams && $leagues => 'cede o elimina los equipos que capitaneas y elimina las ligas de las que eres responsable',
            $teams => 'cede o elimina los equipos que capitaneas',
            default => 'elimina las ligas de las que eres responsable',
        };

        return "Antes de eliminar tu cuenta, {$first}.";
    }

    private function user(): User
    {
        /** @var User $user */
        $user = Auth::user();

        return $user;
    }
}
