<?php

namespace App\Http\Controllers\Api\V1\Users;

use App\Enums\BloodType;
use App\Enums\Country;
use App\Enums\Gender;
use App\Enums\MexicanState;
use App\Http\Controllers\Controller;
use App\Models\Profile;
use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class UserController extends Controller
{
    public function login(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'email' => 'required|email',
            'password' => 'required',
            'device_id' => 'required',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $result = $this->getToken($request->input('email'), $request->input('password'), $request->input('device_id'));

        if ($result['success']) {
            return response()->json($result, $this->successStatus);
        }

        return response()->json(['success' => false, 'error' => 'Unauthorized'], $this->unauthorizedStatus);
    }

    public function register(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:255',
            'email' => 'required|email|indisposable|unique:users',
            'password' => ['required', 'string', 'min:'.User::MIN_PASSWORD_LENGTH],
            'c_password' => 'required|same:password',
            'device_id' => 'required',
        ], [
            'email.indisposable' => 'No se permiten correos electrónicos temporales o desechables.',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        $user = User::create($request->only(['name', 'email', 'password']));

        return response()->json([
            'success' => true,
            'access_token' => $user->createToken($request->input('device_id'))->plainTextToken,
        ], $this->successStatus);
    }

    /**
     * The signed-in user, always: with their profile, or `profile: null`
     * until they create one. Clients use it to know who is signed in.
     */
    public function currentUser(): JsonResponse
    {
        /** @var User $user */
        $user = Auth::user();
        $user->load('profile');

        return response()->json(['success' => true, 'data' => $user], $this->successStatus);
    }

    /**
     * Finds someone by their exact email, so a captain can add them to a
     * team. Only their names are shared (see User::toPublicArray), and the
     * email must match in full: there is no partial or name search to
     * browse other users with. Rate limited by the `user-lookup` limiter.
     */
    public function lookupUser(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'email' => 'required|string|email',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        // Emails are kept as typed at sign-up, so "Ana@Example.com" finds
        // "ana@example.com" too, whatever the database's collation.
        $user = User::whereRaw('lower(email) = ?', [$request->string('email')->lower()->value()])
            ->with('profile')
            ->first();

        if (null === $user) {
            return response()->json(['success' => false, 'message' => 'No encontramos a nadie con ese correo.'], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $user->toPublicArray()], $this->successStatus);
    }

    public function profile(): JsonResponse
    {
        $user = Auth::user();

        if (null === $user->profile) {
            return response()->json(['success' => false, 'message' => 'Usuario no encontrado.'], $this->notFoundStatus);
        }

        return response()->json(['success' => true, 'data' => $user], $this->successStatus);
    }

    /**
     * Creates the signed-in user's profile, or replaces it. Blood type,
     * gender, country and state are codes from App\Enums (listed in the
     * README). Answers with the user as GET /user returns them, so clients
     * can save it as is.
     */
    public function createProfile(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'first_name' => 'required|string|max:255',
            'last_name' => 'required|string|max:255',
            'birth_date' => 'required|date|before_or_equal:today',
            'bloodtype' => ['required', 'integer', Rule::enum(BloodType::class)],
            'phone' => 'required|string|max:255',
            'gender' => ['required', 'integer', Rule::enum(Gender::class)],
            'country' => ['required', 'integer', Rule::enum(Country::class)],
            'state' => ['required', 'integer', Rule::enum(MexicanState::class)],
            // Optional, and null clears them. Text fits its column.
            'about_me' => 'nullable|string|max:255',
            'url_profile_picture' => 'nullable|string|max:255|url:https',
            // Mexican, as the profile is: 10 digits, as the app saves the phone.
            'whatsapp_number' => 'nullable|string|digits:10',
            'instagram_url' => ['bail', 'nullable', 'string', 'max:255', 'url:https', 'regex:'.self::linkTo('instagram.com')],
            'tiktok_url' => ['bail', 'nullable', 'string', 'max:255', 'url:https', 'regex:'.self::linkTo('tiktok.com')],
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'error' => $validator->errors()], $this->badRequestStatus);
        }

        /** @var User $user */
        $user = Auth::user();

        try {
            Profile::updateOrCreate(
                ['user_id' => $user->id],
                $request->only(Profile::EDITABLE_FIELDS)
            );

            return response()->json([
                'success' => true,
                'message' => 'Perfil actualizado correctamente.',
                'data' => $user->load('profile'),
            ], $this->successStatus);
        } catch (QueryException $e) {
            Log::error('Error al actualizar el perfil', ['exception' => $e]);

            return response()->json(['success' => false, 'message' => 'Error al actualizar el perfil.'], $this->internalServerErrorStatus);
        }
    }

    /**
     * A pattern for https links to $site or its subdomains (www., vm.), so a
     * link shown as someone's Instagram can't lead to another site, such as
     * instagram.com.example.com.
     */
    private static function linkTo(string $site): string
    {
        return '#^https://([a-z0-9-]+\.)*'.preg_quote($site, '#').'(/|$)#i';
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()->delete();

        return response()->json(['success' => true, 'message' => 'Successfully logged out'], $this->successStatus);
    }

    public function unauthorized(): JsonResponse
    {
        return response()->json(['success' => false, 'message' => 'Unauthorized'], $this->unauthorizedStatus);
    }

    /**
     * @return array{success: bool, access_token?: string, message?: string}
     */
    private function getToken(string $email, string $password, string $deviceId): array
    {
        $user = User::where('email', $email)->first();

        if (! $user || ! Hash::check($password, $user->password)) {
            return ['success' => false, 'message' => 'Correo electrónico o contraseña incorrectas'];
        }

        return [
            'success' => true,
            'access_token' => $user->createToken($deviceId)->plainTextToken,
        ];
    }
}
