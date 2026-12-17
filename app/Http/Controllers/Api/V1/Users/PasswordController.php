<?php

namespace App\Http\Controllers\Api\V1\Users;

use App\Http\Controllers\Controller;
use App\Models\User;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

/**
 * For people who forgot their password: they ask for a link by email, and
 * choose a new password with the token it carries.
 */
class PasswordController extends Controller
{
    /**
     * Emails a link to choose a new password. The answer is the same whether
     * the email has an account or not, and the link is sent after answering,
     * so neither the answer nor how long it takes tells them apart. Nobody
     * gets more than one link a minute (`throttle` in config/auth.php).
     */
    public function forgotPassword(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'email' => 'required|string|email',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $email = $request->string('email')->value();

        defer(fn () => Password::sendResetLink(['email' => $this->matching($email)]));

        return response()->json([
            'success' => true,
            'message' => 'Si hay una cuenta con ese correo, le enviamos un enlace para cambiar la contraseña.',
        ], $this->successStatus);
    }

    /**
     * Sets a new password with the token from the email, which works once.
     * Every session of the account ends, in case someone else had one, and
     * the user signs in again with the new password.
     */
    public function resetPassword(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'email' => 'required|string|email',
            'token' => 'required|string',
            'password' => ['required', 'string', 'min:'.User::MIN_PASSWORD_LENGTH],
            'c_password' => 'required|same:password',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $status = Password::reset([
            'email' => $this->matching($request->string('email')->value()),
            'token' => $request->input('token'),
            'password' => $request->input('password'),
        ], function (User $user, string $password): void {
            DB::transaction(function () use ($user, $password): void {
                $user->forceFill(['password' => $password, 'remember_token' => Str::random(60)])->save();
                $user->tokens()->delete();
            });
        });

        // An unknown email gets the same answer as a wrong, used or old token.
        if ($status !== Password::PasswordReset) {
            return response()->json([
                'success' => false,
                'message' => 'El enlace para cambiar la contraseña no es válido o ya venció. Pide uno nuevo.',
            ], $this->badRequestStatus);
        }

        return response()->json([
            'success' => true,
            'message' => 'Contraseña actualizada correctamente. Inicia sesión con la nueva.',
        ], $this->successStatus);
    }

    /**
     * Emails are kept as typed at sign-up, so "Ana@Example.com" finds
     * "ana@example.com" too, whatever the database's collation.
     */
    private function matching(string $email): Closure
    {
        return fn ($query) => $query->whereRaw('lower(email) = ?', [Str::lower($email)]);
    }
}
