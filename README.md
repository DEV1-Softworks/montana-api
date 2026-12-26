# Montana API

REST API for Montana, built with Laravel 13 and authenticated with Laravel Sanctum personal access tokens. The repository also holds Montana's [web app](#web-app), in `pwa/` and served at `/app/`.

## Requirements

- PHP 8.3 or newer, with the `fileinfo`, `mbstring`, `pdo_mysql` and `pdo_sqlite` extensions
- Composer 2
- MySQL 8 / MariaDB 10, or Docker with Laravel Sail (`docker-compose.yml`)
- Node.js 26 for the web app (`pwa/.nvmrc`; with nvm: `nvm install 26 && nvm use 26`)

## Setup

```bash
composer install
cp .env.example .env
php artisan key:generate
php artisan migrate
php artisan serve
```

The list of disposable email domains is refreshed by the scheduler (`disposable:update`, daily). In production, run the scheduler with a cron entry for `php artisan schedule:run`. Until the first update, the list bundled with `propaganistas/laravel-disposable-email` is used.

## API versioning

All endpoints are versioned under `/api/{version}`. The current version is **v1**: `/api/v1/...`.

| Piece       | Location                                         |
|-------------|--------------------------------------------------|
| Routes      | `routes/api/v1.php` (mounted in `routes/api.php`) |
| Controllers | `app/Http/Controllers/Api/V1`                    |
| Route names | `api.v1.*`                                       |
| Tests       | `tests/Feature/Api/V1`                           |

To introduce **v2**, add `routes/api/v2.php`, mount it in `routes/api.php` with `Route::prefix('v2')->name('api.v2.')`, and put its controllers in `app/Http/Controllers/Api/V2`. Existing versions keep working unchanged until they are retired.

### Authentication

`POST /api/v1/register` and `POST /api/v1/login` return an `access_token`. Send it on every other request:

```
Authorization: Bearer <access_token>
```

`POST /api/v1/logout` revokes the token used for the request. Unauthenticated requests get a `401` JSON response.

| Situation                                                  | Answer                                              |
|------------------------------------------------------------|-----------------------------------------------------|
| Registering with a password of fewer than 8 characters     | `400`, with the message under `error.password`      |
| Signing in with a wrong email or password                  | `401`                                               |
| A 6th sign-in attempt in a minute, same email and address  | `429`, with `Retry-After` and a Spanish `message`   |

- The minimum (`User::MIN_PASSWORD_LENGTH`) counts characters, so an emoji is one. Registering and resetting a password check it, and signing in doesn't: accounts created with a shorter password before it existed still sign in. The web app checks it too, before sending.
- The sign-in limit (`AppServiceProvider::LOGIN_ATTEMPTS_PER_MINUTE`) counts every attempt, right password or not, and ignores upper and lower case in the email. Someone guessing one account's password from one address gets 5 tries a minute; that email from other addresses, and other emails from that address, are not held back. On top of it come the API's [request limits](#request-limits).

### Forgotten passwords

1. `POST /api/v1/password/forgot` with an `email` sends that account a link to choose a new password. It always answers `200` with the same `message`, whether or not the email has an account, and sends the email after answering, so the answer doesn't tell.
2. The link opens the web app at `/app/password/reset#token=…&email=…`. What follows the `#` is never sent to a server, so the token stays out of logs.
3. `POST /api/v1/password/reset` with `email`, `token`, `password` and `c_password` sets the new password and ends every session of the account. The user then signs in with it.

| Situation                                                  | Answer                                              |
|------------------------------------------------------------|-----------------------------------------------------|
| A link that was used, is over an hour old, or was replaced by a newer one | `400`, with a Spanish `message`      |
| An email, password or other field that isn't valid         | `400`, with the messages under `error`; the link still works |
| An 11th link in a minute from one address, or a 6th in an hour for one email | `429`, with `Retry-After` and a Spanish `message` |

- An account gets one link a minute at most. Asking again sooner answers `200` but sends nothing.
- The lifetime (`expire`) and that minute (`throttle`) are in `config/auth.php`; the limits are in `AppServiceProvider`. The scheduler deletes expired links daily.
- The email is `App\Notifications\ResetPassword`. Its link is built from `APP_URL`, never from the request's `Host` header, which whoever sends the request controls.
- If the email can't be sent, the answer is still `200` and the error goes to the log.

In development, `MAIL_MAILER=log` (the default in `.env.example`) writes emails to `storage/logs/laravel.log`, where the link can be copied from. See [Deployment](#deployment) for sending them.

### Your own account

A signed-in user changes their name, their email and their password, and deletes their account, themselves. A new email, a new password and deleting ask for the password the account has, so a session left open on a phone isn't enough for any of them.

| Endpoint                       | What it takes                                                    |
|--------------------------------|------------------------------------------------------------------|
| `PUT /api/v1/user`             | `name` and `email`, and `current_password` when the email changes |
| `PUT /api/v1/user/password`    | `current_password`, `password` and `c_password`                  |
| `DELETE /api/v1/user`          | `password`, in the body                                          |

Changing the name or the email:

- `PUT /api/v1/user` takes both, as the account is to have them, and answers with the user under `data`, as `GET /api/v1/user` returns them, and "Datos actualizados correctamente.". Sending what the account already has changes nothing.
- The name follows the rules of [signing up](#authentication) (up to 255 characters) and needs no password.
- A new email needs `current_password`: it is what the user signs in with, and where a [forgotten password](#forgotten-passwords) is recovered. Without it the answer is `400` with "Escribe tu contraseña actual para cambiar tu correo electrónico." under `error.current_password`; a wrong one gets "La contraseña actual no es correcta.". Nothing changes then, the name neither.
- An email written differently ("Ana@Example.com" for "ana@example.com") counts as a new one.
- The email of another account, however it is written, gets `400` with "Ya hay una cuenta con este correo electrónico." under `error.email`. That is only told to someone who gave the right password. Disposable addresses are refused as on signing up; an account that already has one keeps it.
- The change is immediate, and nothing is emailed to either address: the new one is not verified, as it isn't on signing up.
- Every session stays signed in, since the password is the same. A [link to choose a password](#forgotten-passwords) emailed to the old address stops working, and the old address is free for a new account.

Changing the password:

- The new one follows the rules of [signing up](#authentication), and can't be the one the account has ("La contraseña nueva debe ser distinta de la actual.").
- The session that asked stays signed in. Every other session of the account ends, and so does a [link to choose a password](#forgotten-passwords) that was emailed before.
- A wrong `current_password` gets `400` with "La contraseña actual no es correcta." under `error.current_password`.

Deleting the account is for good:

- It takes everything that is the user's alone: their profile, their place in the teams they play on (the ones they left too), the [invitations](#invitations-to-a-team) they hadn't answered, the goals, points and cards [noted for them](#scorers-and-cards) in matches, and their sessions. The matches, their results and what was noted of other players stay.
- Their [suspensions](#suspensions) go with their cards, so they leave those lists.
- A user who captains a team or is responsible for a league can't delete their account yet: those are other people's too, and would be left with nobody to run them. They get `409` with what to hand over or delete first, and nothing is deleted:

  ```json
  {
    "success": false,
    "message": "Antes de eliminar tu cuenta, cede o elimina los equipos que capitaneas.",
    "data": {
      "teams": [{ "id": 7, "team_name": "Team Rex" }],
      "leagues": []
    }
  }
  ```

- Teams and leagues they deleted before don't hold them. A deleted team keeps its matches in its tournaments, as always.
- A wrong `password` gets `400` with "La contraseña no es correcta." under `error.password`.
- Afterwards the email is free: signing up with it again makes a new account, with nothing of the old one.

| Situation                                                        | Answer                                            |
|------------------------------------------------------------------|---------------------------------------------------|
| A 6th request to these endpoints in a minute, by the same user   | `429`, with `Retry-After` and a Spanish `message` |

That limit (`AppServiceProvider::PASSWORD_CHECKS_PER_MINUTE`) is shared by the three endpoints and counts every request, right password or not and a change of name too, so none can be used to guess it.

A captain who wants to leave can [hand the team over](#handing-a-team-over) to one of its players first, instead of deleting it. There is no handing a league over to someone else yet: a responsible user who wants to leave has to delete it.

### Security headers

Every response Laravel sends carries these (`App\Http\Middleware\SecurityHeaders`), errors and the maintenance page included. A response that already has one of them keeps its own.

| Header                      | Value                                                  | So that                                                        |
|-----------------------------|--------------------------------------------------------|----------------------------------------------------------------|
| `X-Content-Type-Options`    | `nosniff`                                              | Browsers go by the `Content-Type`: JSON never runs as a page   |
| `Referrer-Policy`           | `no-referrer`                                          | Links out, such as to Google Maps, don't reveal the page they came from |
| `X-Frame-Options`           | `DENY`                                                 | No other site can show Montana in a frame (older browsers)     |
| `Content-Security-Policy`   | `default-src 'none'; frame-ancestors 'none'`; on HTML pages only `frame-ancestors 'none'` | JSON loads nothing, and nothing can be framed |
| `Permissions-Policy`        | `camera=(), microphone=(), geolocation=(), payment=()` | Features Montana doesn't use stay off                          |
| `Strict-Transport-Security` | `max-age=31536000`, only over HTTPS                    | Browsers keep using HTTPS for a year                           |

HTML pages get only `frame-ancestors` because Laravel's error pages have inline styles, and the web app brings its own policy: a `<meta>` tag added to its `index.html` when it is built (`pwa/build/contentSecurityPolicy.ts`). Being in the page, it applies however the page arrives: from Laravel, from the web server, or from the service worker without signal. It lets the page load only the app's own files and connect only to the API, so injected HTML can't run a script or send data to another site. The inline style that shows "Cargando Montana…" is allowed by its hash, worked out from the built page, and the build fails if an inline script appears. If `VITE_API_BASE_URL` points to another domain, the build adds that domain to the policy.

The `local` disk doesn't serve files (`'serve' => false` in `config/filesystems.php`), so there are no `/storage/{path}` routes for reading or uploading with signed links.

### Request limits

Every API route counts against one limit, by who is calling (the `api` limiter in `AppServiceProvider`):

| Who calls                      | Requests a minute | Counted by                             | Constant                        |
|--------------------------------|-------------------|----------------------------------------|---------------------------------|
| A signed-in user               | 300               | The user, across devices and addresses | `API_REQUESTS_PER_MINUTE`       |
| Anyone else                    | 60                | The IP address                         | `GUEST_API_REQUESTS_PER_MINUTE` |

The next request in that minute gets `429`, with `Retry-After` in seconds:

```json
{
  "success": false,
  "message": "Hiciste demasiadas solicitudes. Espera un minuto e inténtalo de nuevo."
}
```

- Answers say where the caller stands, in `X-RateLimit-Limit` and `X-RateLimit-Remaining`. On a route with a smaller limit of its own, they describe that one.
- The two don't mix: people signed in are not held back by others at their address, such as a venue's Wi-Fi.
- A signed-in user gets more because the web app asks for up to 7 things to draw a screen, and sends in a row the changes it saved without signal. At 60, a captain moving fast between screens could run out through no fault of theirs.
- Signing in, password links, checking the current password, looking someone up by email and inviting players have smaller limits of their own, described with each. A request counts against both.
- A request that needs a session and has none, or has a token that is no longer good, gets `401` and is not counted.
- The web app treats `429` as a temporary problem: a change waits in its queue for at least `Retry-After` and is sent again ([details](#how-it-handles-a-bad-connection)).

### Validation errors

Invalid input gets `400`, with one or more messages per field under `error`. The messages are in Spanish and name each field in Spanish, so clients can show them as they are:

```json
{
  "success": false,
  "error": {
    "birth_date": ["La fecha de nacimiento no puede ser futura."],
    "bloodtype": ["El campo tipo de sangre es obligatorio."]
  }
}
```

They come from `resources/lang/es/validation.php` (`APP_LOCALE=es`, the default). When a new endpoint validates a new field, add the field's Spanish name under `attributes`, or its messages will name it as sent, `birth_date`. The file has a message for every rule Laravel has, and a test fails if a Laravel update adds a rule without one.

### Retrying writes safely (`Idempotency-Key`)

On a weak mobile signal a client can lose the response to a request the API did process, then send it again. To make that retry harmless, authenticated `POST`, `PUT` and `DELETE` requests accept an `Idempotency-Key` header: a unique value per change, such as a UUID, that stays the same on every retry of that change.

```
Idempotency-Key: 6f1c2b9e-3c4d-4e5f-8a7b-9c0d1e2f3a4b
```

| Situation                                                        | Response                                               |
|------------------------------------------------------------------|--------------------------------------------------------|
| First request with the key                                       | Runs normally                                          |
| Same key and same request, after the first one succeeded         | The first response again, with `Idempotent-Replayed: true`; nothing runs twice |
| Same key and same request, while the first one is still running  | `409`, with `Retry-After` (seconds)                    |
| Same key with a different method, path or body                   | `422`                                                  |
| Key longer than 255 characters, or not visible ASCII             | `400`, with the message under `error.idempotency_key`  |

- Keys belong to the signed-in user and are kept for 7 days (`IdempotencyKey::RETENTION_DAYS`). The scheduler deletes older ones daily with `model:prune`.
- Only successful (`2xx`) responses are kept. A request that failed changed nothing, so retrying it with the same key runs it again.
- A request still marked as running after 60 seconds is assumed to have died, and the next retry runs.
- The header is optional: requests without it, reads and unauthenticated endpoints behave as before.

The implementation is `App\Http\Middleware\HandleIdempotencyKey` (route alias `idempotent`). It follows the IETF draft [The Idempotency-Key HTTP Header Field](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/).

### v1 endpoints

| Method | Path                                  | Auth |
|--------|---------------------------------------|------|
| POST   | `/api/v1/register`                    | No   |
| POST   | `/api/v1/login`                       | No   |
| POST   | `/api/v1/password/forgot`             | No   |
| POST   | `/api/v1/password/reset`              | No   |
| POST   | `/api/v1/logout`                      | Yes  |
| GET    | `/api/v1/user`                        | Yes  |
| PUT    | `/api/v1/user`                        | Yes  |
| DELETE | `/api/v1/user`                        | Yes  |
| PUT    | `/api/v1/user/password`               | Yes  |
| GET    | `/api/v1/user/profile`                | Yes  |
| GET    | `/api/v1/user/teams`                  | Yes  |
| GET    | `/api/v1/user/moved-fixtures`         | Yes  |
| GET    | `/api/v1/user/suspensions`            | Yes  |
| POST   | `/api/v1/user/profile`                | Yes  |
| POST   | `/api/v1/users/lookup`                | Yes  |
| GET    | `/api/v1/teams`                       | Yes  |
| POST   | `/api/v1/teams`                       | Yes  |
| GET    | `/api/v1/teams/{id}`                  | Yes  |
| PUT    | `/api/v1/teams/{id}`                  | Yes  |
| DELETE | `/api/v1/teams/{id}`                  | Yes  |
| PUT    | `/api/v1/teams/{id}/captain`          | Yes  |
| GET    | `/api/v1/teams/{id}/members`          | Yes  |
| GET    | `/api/v1/teams/{id}/fixtures`         | Yes  |
| GET    | `/api/v1/teams/{id}/suspensions`      | Yes  |
| PUT    | `/api/v1/teams/{id}/calendar`         | Yes  |
| DELETE | `/api/v1/teams/{id}/calendar`         | Yes  |
| POST   | `/api/v1/teams/lookup`                | Yes  |
| POST   | `/api/v1/teams/members/drop`          | Yes  |
| GET    | `/api/v1/teams/{id}/invitations`      | Yes  |
| POST   | `/api/v1/teams/{id}/invitations`      | Yes  |
| DELETE | `/api/v1/teams/{id}/invitations/{userId}` | Yes |
| GET    | `/api/v1/user/invitations`            | Yes  |
| PUT    | `/api/v1/user/invitations/{teamId}`   | Yes  |
| DELETE | `/api/v1/user/invitations/{teamId}`   | Yes  |
| GET    | `/api/v1/leagues`                     | Yes  |
| POST   | `/api/v1/leagues`                     | Yes  |
| PUT    | `/api/v1/leagues/{id}`                | Yes  |
| DELETE | `/api/v1/leagues/{id}`                | Yes  |
| GET    | `/api/v1/leagues/{leagueId}/tournaments` | Yes |
| POST   | `/api/v1/leagues/{leagueId}/tournaments` | Yes |
| PUT    | `/api/v1/tournaments/{id}`            | Yes  |
| DELETE | `/api/v1/tournaments/{id}`            | Yes  |
| PUT    | `/api/v1/tournaments/{id}/public-link` | Yes |
| DELETE | `/api/v1/tournaments/{id}/public-link` | Yes |
| PUT    | `/api/v1/tournaments/{id}/public-suspensions` | Yes |
| DELETE | `/api/v1/tournaments/{id}/public-suspensions` | Yes |
| GET    | `/api/v1/public/tournaments/{token}`  | No   |
| GET    | `/api/v1/public/teams/{token}/calendar.ics` | No |
| GET    | `/api/v1/tournaments/{id}/teams`      | Yes  |
| POST   | `/api/v1/tournaments/{id}/teams`      | Yes  |
| DELETE | `/api/v1/tournaments/{id}/teams/{teamId}` | Yes |
| PUT    | `/api/v1/tournaments/{id}/groups`     | Yes  |
| PUT    | `/api/v1/tournaments/{id}/teams/{teamId}/group` | Yes |
| GET    | `/api/v1/tournaments/{id}/fixtures`   | Yes  |
| POST   | `/api/v1/tournaments/{id}/fixtures`   | Yes  |
| DELETE | `/api/v1/tournaments/{id}/fixtures`   | Yes  |
| PUT    | `/api/v1/tournaments/{id}/fixtures/{fixtureId}` | Yes |
| PUT    | `/api/v1/tournaments/{id}/fixtures/{fixtureId}/postponement` | Yes |
| PUT    | `/api/v1/tournaments/{id}/fixtures/{fixtureId}/result` | Yes |
| DELETE | `/api/v1/tournaments/{id}/fixtures/{fixtureId}/result` | Yes |
| GET    | `/api/v1/tournaments/{id}/standings`  | Yes  |
| GET    | `/api/v1/tournaments/{id}/stats`      | Yes  |
| GET    | `/api/v1/tournaments/{id}/fixtures/{fixtureId}/stats` | Yes |
| PUT    | `/api/v1/tournaments/{id}/fixtures/{fixtureId}/stats` | Yes |
| POST   | `/api/v1/tournaments/{id}/playoffs`   | Yes  |
| DELETE | `/api/v1/tournaments/{id}/playoffs`   | Yes  |

Run `php artisan route:list --path=api` for the full list.

`GET /api/v1/user` returns the signed-in user with their profile, or `"profile": null` until they create one, so clients can always tell who is signed in. `GET /api/v1/user/profile` answers `404` until the user has a profile.

`GET /api/v1/teams` lists the teams the signed-in user captains; `GET /api/v1/user/teams` lists the ones they play on, by name. Teams they were dropped from, and deleted teams, are left out.

`POST /api/v1/teams` creates a team captained by the signed-in user. It needs `team_name` (up to 255 characters) and `foundation_date`, and answers with the new team under `data`, as `GET /api/v1/teams/{id}` returns it, so clients learn its id. It may also take `team_logo`, an `https://` link to the image, and `brochure`, up to 255 characters. `PUT /api/v1/teams/{id}` takes the same fields and checks them the same way, but leaves the logo as it is.

A team plays one sport: `sport` is required on both, with a code from [Sports](#sports). A team that is in a tournament keeps its sport: changing it gets `400` ("El equipo ya está en un torneo. Mientras lo esté no puede cambiar de deporte.").

A team is also of one branch: `branch` takes a code from [Branches](#branches), of the ones its sport has. It is optional: a team created without it has `null`, and updating without it keeps the one the team has. A branch its sport doesn't have gets `400` ("En fútbol soccer no hay rama mixta."), and so does changing it while the team is in a tournament of another branch ("El equipo ya está en un torneo de otra rama. Mientras lo esté no puede cambiar de rama.").

### Sports

Montana runs three sports. Every team and every tournament has one, and a team only gets into a tournament of its own. The tournament's sport decides how its results, standings, playoffs and [players' numbers](#scorers-and-cards) work, and whether it has [suspensions](#suspensions):

| `sport` | Sport             | Scores are | Win, draw (standings) | A no-show loses | A playoff tie that is level              | Playoffs are called | Players can be noted with | Cards suspend players |
|---------|-------------------|------------|-----------------------|-----------------|------------------------------------------|---------------------|---------------------------|-----------------------|
| `1`     | Soccer            | goals      | 3, 1 points           | 3-0             | Needs the penalties                      | "liguilla"          | Goals and cards           | Yes                   |
| `2`     | American football | points     | 2, 1 points           | 1-0             | Refused: the score includes the overtime | "postemporada"      | Points                    | No: it has no cards   |
| `3`     | Flag football     | points     | 2, 1 points           | 1-0             | Refused: the score includes the overtime | "postemporada"      | Points                    | No: it has no cards   |

- In American football and flag football a draw counts as half a win, which is how their tables are ranked.
- Flag football is counted like American football in everything: wherever this document says what American football does, flag football does the same. They differ in their [branches](#branches), and in how long a match takes in a team's [calendar](#a-teams-calendar). They are different sports all the same: a team of one doesn't get into a tournament of the other.
- Everything else is the same for all: the formats, the [groups](#groups), the tie-breakers of the standings, and how the playoffs are laid out.
- Teams and tournaments made before there were several sports are soccer.
- The codes and rules are defined in `App\Enums\Sport`, and the web app keeps the same ones in `pwa/src/api/sports.ts`: change both together, and never renumber a code, because saved teams and tournaments keep theirs.

### Branches

Who plays: every team and every tournament can be of one branch, and a team only gets into a tournament of its own.

| `branch` | Branch            | In Spanish | Sports that have it                          |
|----------|-------------------|------------|----------------------------------------------|
| `1`      | Men's             | "varonil"  | All                                          |
| `2`      | Women's           | "femenil"  | All                                          |
| `3`      | Mixed             | "mixta"    | Flag football only                           |

- A tournament is of one branch. A league that runs the men's and the women's makes a tournament for each.
- Teams and tournaments made before there were branches have none (`null`) until someone chooses it. A team without a branch gets into any tournament of its sport, and a tournament without one takes any team of its sport: the rule only applies once both have one.
- The API never requires `branch`, so older clients keep working. The web app asks for it whenever a team or a tournament is created or edited.
- Nothing ties a branch to the gender in its players' profiles: who plays on a team is its captain's call.
- The codes are defined in `App\Enums\Branch`, and which ones a sport has in `App\Enums\Sport::branches()`. The web app keeps the same ones in `pwa/src/api/branches.ts`: change both together, and never renumber a code, because saved teams and tournaments keep theirs.

### Profile

`POST /api/v1/user/profile` creates the signed-in user's profile, or replaces it. These fields are required:

| Field        | Value                                                                  |
|--------------|------------------------------------------------------------------------|
| `first_name` | Up to 255 characters                                                   |
| `last_name`  | Up to 255 characters                                                   |
| `birth_date` | A date, not in the future                                              |
| `phone`      | Text, up to 255 characters. The web app sends 10 digits, `5512345678`  |
| `bloodtype`  | `1` A+, `2` A−, `3` B+, `4` B−, `5` AB+, `6` AB−, `7` O+, `8` O−        |
| `gender`     | `1` male (Masculino), `2` female (Femenino)                            |
| `country`    | `52`, Mexico by its calling code: the only country for now             |
| `state`      | The state's INEGI code, `1` to `32`: `9` is Ciudad de México, `19` Nuevo León |

These are optional. A field left out keeps its value, and `null` clears it:

| Field                 | Value                                                                 |
|-----------------------|-----------------------------------------------------------------------|
| `about_me`            | Up to 255 characters                                                  |
| `url_profile_picture` | An `https://` link to the picture                                     |
| `whatsapp_number`     | 10 digits, as text: `"5512345678"`                                    |
| `instagram_url`       | An `https://` link on instagram.com or a subdomain, such as `www.`    |
| `tiktok_url`          | An `https://` link on tiktok.com or a subdomain, such as `vm.`        |

Links are up to 255 characters. Requiring `https://` keeps out `javascript:` links, and the site check keeps a link shown as someone's Instagram from leading anywhere else.

Any other code or value gets `400`. The answer holds the user with their new profile under `data`, as `GET /api/v1/user` returns them. The codes come back as numbers, `bloodtype` included.

The codes are defined in `App\Enums` (`BloodType`, `Gender`, `Country` and `MexicanState`, which lists every state). The web app keeps the same lists in `pwa/src/api/profileCodes.ts`: change both together, and never renumber a code, because saved profiles keep theirs.

### Team members

| Endpoint                          | Who may call it                                                   |
|-----------------------------------|-------------------------------------------------------------------|
| `GET /api/v1/teams/{id}/members`  | The team's captain and its players                                |
| `POST /api/v1/teams/members/drop` | The team's captain, or a player removing themselves (leaving the team) |

Nobody is added to a team directly: a player joins by accepting the captain's [invitation](#invitations-to-a-team).

Anyone else gets `403`. An unknown team gets `404`, and so does a deleted one, except when dropping: a player can still leave a deleted team, and its captain can still drop its players. So a team deleted while a player's "leave" waited for signal never causes an error, and if the team is ever restored, the people who left stay off it.

Dropping someone who isn't on the team, because they were already dropped, left, or never played on it, answers `200` with `"message": "El usuario no estaba en el equipo."` and changes nothing. So a player dropped from two phones, or who left while the captain's drop waited for signal, never causes an error. Only the captain may drop someone else, even then.

The list returns each player's membership with a `user` holding only their names, never their email, phone or other profile details:

```json
{
  "success": true,
  "members": [
    {
      "id": 1,
      "team_id": 7,
      "user_id": 12,
      "created_at": "2026-12-04T18:30:00.000000Z",
      "updated_at": "2026-12-04T18:30:00.000000Z",
      "deleted_at": null,
      "user": { "id": 12, "name": "Ana", "first_name": "Ana", "last_name": "López" }
    }
  ]
}
```

`first_name` and `last_name` come from the player's profile and are `null` until they create one. Dropped players are not listed.

### Handing a team over

`PUT /api/v1/teams/{id}/captain` makes one of the team's players its captain, in place of the signed-in user. It takes `user_id`, the new captain's id, and answers with the team under `data`, with its new `captain_user_id`, and `"message": "Equipo cedido correctamente."`.

- Only the captain may call it. Anyone else gets `403` ("Solo el capitán puede ceder el equipo."), before their input is checked: the team's players and the responsible user of a league it plays in too.
- The new captain has to play on the team now. Anyone else gets `400` with "Solo puedes ceder el equipo a alguien que juegue en él." under `error.user_id`: someone who was dropped or left, a player of another team, an id that doesn't exist. So a captain [invites](#invitations-to-a-team) them first, and waits for them to accept.
- Handing it to yourself gets `400` with "Ya eres el capitán de este equipo." under `error.user_id`.
- An unknown or deleted team gets `404`.

It happens at once: the new captain is not asked to accept, but they play on the team because they accepted to. From then on the team is in their `GET /api/v1/teams`, they are the one who edits it, invites and drops players and is told about its suspended players, and the former captain gets `403` on all of that. Only the new captain can hand it back.

Nobody's place on the team changes. The new captain keeps playing on it, and the former one stays a player only if they already were one. The team keeps its tournaments, matches and everything recorded in them.

A second hand-over sent by the former captain, from another phone or after the first one went through, gets `403` and changes nothing. A repeat of the same request with the same [`Idempotency-Key`](#retrying-writes-safely-idempotency-key) gets the first answer again.

Once they captain no team, the former captain can [delete their account](#your-own-account).

### Invitations to a team

Nobody is put on a team without their say: the captain invites them, and they join once they accept. An invitation is known by its team and its player, since there is one at most for the two of them.

| Endpoint                                         | Who may call it      | What it does                                   |
|--------------------------------------------------|----------------------|------------------------------------------------|
| `POST /api/v1/teams/{id}/invitations`            | The team's captain   | Invites the player in `user_id`                |
| `GET /api/v1/teams/{id}/invitations`             | The team's captain   | Lists the ones that haven't been answered      |
| `DELETE /api/v1/teams/{id}/invitations/{userId}` | The team's captain   | Takes that player's invitation back            |
| `GET /api/v1/user/invitations`                   | Any signed-in user   | Lists the invitations they have to answer      |
| `PUT /api/v1/user/invitations/{teamId}`          | The invited player   | Accepts that team's invitation                 |
| `DELETE /api/v1/user/invitations/{teamId}`       | The invited player   | Turns it down                                  |

The captain's side:

- Inviting answers with the invitation under `data`, with the player's names as the roster shows them, and "Invitación enviada. Se unirá al equipo cuando la acepte.". Until then the player is not on the team: not in its members, not among the teams they play on, and the captain can't [hand the team over](#handing-a-team-over) to them.
- Inviting someone twice is still one invitation, and answers with it. Someone who already plays on the team gets no invitation: `200` with "Ya juega en el equipo." and `"data": null`.
- A captain who invites themselves joins at once ("Ya juegas en el equipo.", `"data": null`): asking is their answer.
- Anyone but the captain gets `403` ("Solo el capitán puede invitar jugadores al equipo."), before the input is checked: the team's players don't invite, and don't see who was invited. An unknown or deleted team gets `404`, and an unknown `user_id` gets `400`.
- Taking back an invitation that isn't there, because the player answered it or it was taken back before, answers `200` with "No había una invitación pendiente." and changes nothing. It never takes a player off the team: that is what dropping is for.
- A captain sends up to 10 invitations a minute (`AppServiceProvider::TEAM_INVITATIONS_PER_MINUTE`); the next one gets `429` with `Retry-After`. An invitation shows on the home screen of whoever gets it, so this keeps scripts from inviting everyone.

The player's side:

- `GET /api/v1/user/invitations` lists theirs, the newest first, each with its `team` (`id`, `team_name`, `sport`, `branch`, `team_logo`, `foundation_date`) and its `captain`'s names:

  ```json
  {
    "success": true,
    "data": [
      {
        "id": 3,
        "team_id": 7,
        "created_at": "2026-12-23T18:30:00.000000Z",
        "team": { "id": 7, "team_name": "Team Rex", "sport": 1, "team_logo": null, "foundation_date": "2023-08-19" },
        "captain": { "id": 1, "name": "Ana", "first_name": "Ana", "last_name": "López" }
      }
    ]
  }
  ```

- Accepting answers with the team under `data` and "Ya juegas en Team Rex.". Accepting again, from another phone, is not an error. Without an invitation, because the captain took it back, the team was deleted or there never was one, it gets `404` ("La invitación ya no está disponible.").
- Turning it down answers `200` ("Invitación rechazada."), also when there was nothing to turn down. The captain is not told: the invitation just stops waiting, and they may invite again.

Invitations go with what they belong to: deleting a team takes its invitations, and deleting an account takes the ones it had. A team that is handed over keeps its invitations, for the new captain to see or take back. Players who were on a team before invitations existed stay on it.

### Finding a player by email

To invite a player, a captain needs their user id. `POST /api/v1/users/lookup` with `{"email": "beto@example.com"}` finds them, sharing the same names as the roster and nothing else:

```json
{
  "success": true,
  "data": { "id": 12, "name": "beto99", "first_name": "Beto", "last_name": "Ruiz" }
}
```

| Situation                          | Answer                                              |
|------------------------------------|-----------------------------------------------------|
| Nobody has that email              | `404`, "No encontramos a nadie con ese correo."     |
| Missing or invalid email           | `400`, with the message under `error.email`         |
| More than 10 lookups in a minute   | `429`, with `Retry-After`                           |

- The whole email must match; upper and lower case don't matter. There is no partial or name search, so nobody can browse the users.
- It is a `POST` so the email travels in the body, not in URLs that end up in logs.
- Any signed-in user may look someone up. The limit (per user, `AppServiceProvider::USER_LOOKUPS_PER_MINUTE`) is there because the answer tells whether an email has an account.

### Leagues

| Endpoint                        | Who may call it                              |
|---------------------------------|----------------------------------------------|
| `GET /api/v1/leagues`           | Any signed-in user                           |
| `POST /api/v1/leagues`          | Any signed-in user, who becomes responsible for the league |
| `PUT /api/v1/leagues/{id}`      | The league's responsible user                |
| `DELETE /api/v1/leagues/{id}`   | The league's responsible user                |

Creating and updating take `league_name` and `address` (up to 255 characters each), `latitude` and `longitude`. `POST` answers with the new league under `data`, as the list returns it, so clients learn its id. The API sets `responsible_user_id` itself and ignores it in requests: a league can't be created in someone else's name or handed to someone else. Anyone else gets `403` ("Solo el responsable de la liga puede modificarla." or "… eliminarla."), before their input is checked. An unknown or deleted league gets `404`.

A league also has a `timezone`: the one its matches' times are in. A match's time is the one on the clock at its field, and this says which clock that is, so a team's [calendar](#a-teams-calendar) shows the match at the right hour on every phone. It also says [which day it is](#today-at-the-field) there. It is one of Mexico's, by the name the world's time zone database gives it:

| `timezone`              | Where                                                          | Hours from UTC             |
|-------------------------|----------------------------------------------------------------|----------------------------|
| `America/Mexico_City`   | Centro: most of the country                                    | −6 all year                |
| `America/Cancun`        | Sureste: Quintana Roo                                          | −5 all year                |
| `America/Mazatlan`      | Pacífico: Sonora, Sinaloa, Nayarit, Baja California Sur        | −7 all year                |
| `America/Tijuana`       | Noroeste: Baja California                                      | −8, and −7 in summer       |
| `America/Matamoros`     | The border from Ojinaga to Matamoros, which changes its clocks with the United States | −6, and −5 in summer |
| `America/Ciudad_Juarez` | Ciudad Juárez and its neighbours, which do too                 | −7, and −6 in summer       |

- It is optional. A new league that doesn't say gets `America/Mexico_City`, and so did the leagues there were before it existed. A league changed without saying keeps the one it has.
- Anything else gets `400` under `error.timezone` ("El valor del campo zona horaria no es válido."), other names for the same clocks included, such as `America/Monterrey`.
- Changing it moves the hour of the league's matches in its teams' calendars, and the moment each of their days ends.

### Today at the field

A match's day is over when it ends on the clock at its field, which is its league's: not when it ends in UTC, and not when it ends on the phone looking at it. At 05:30 UTC on January 18 it is already the 18th in Cancún, and still the 17th in Mexico City and Tijuana.

| A match of the 17th, in a league in | Is today's or later until (UTC, in January) |
|-------------------------------------|---------------------------------------------|
| `America/Cancun`                    | `2027-01-18T05:00:00Z`                      |
| `America/Mexico_City`, `America/Matamoros` | `2027-01-18T06:00:00Z`               |
| `America/Mazatlan`, `America/Ciudad_Juarez` | `2027-01-18T07:00:00Z`              |
| `America/Tijuana`                   | `2027-01-18T08:00:00Z`                      |

In summer the two on the border that change their clocks, and Tijuana, end theirs an hour sooner.

- The API goes by it in [`GET /user/moved-fixtures`](#moved-matches), which leaves out a moved match once its day passed at its field (the `dayNotPassed` scope of `App\Models\Fixture`).
- Clients go by it wherever a match is "still to come": so [a team's matches](#a-teams-matches) and the moved ones come with the `timezone` of their league in their `tournament`, and the [public link](#public-link) with it in its `tournament`. A tournament's own [fixtures](#fixtures) don't repeat it: its league has it.
- Nothing else depends on the day: a result can be recorded, and a match moved or postponed, on any day. A birth date has no league: it is checked against the day in UTC.

### Tournaments

| Endpoint                                      | Who may call it                 |
|-----------------------------------------------|---------------------------------|
| `GET /api/v1/leagues/{leagueId}/tournaments`  | Any signed-in user              |
| `POST /api/v1/leagues/{leagueId}/tournaments` | The league's responsible user   |
| `PUT /api/v1/tournaments/{id}`                | The league's responsible user   |
| `DELETE /api/v1/tournaments/{id}`             | The league's responsible user   |

A tournament belongs to one league, and only that league's responsible user may create, change or delete its tournaments.

- Creating and updating take these fields. The first six are required:

  | Field             | Value                                                                                   |
  |-------------------|-----------------------------------------------------------------------------------------|
  | `tournament_name` | Up to 255 characters                                                                    |
  | `sport`           | A code from [Sports](#sports): `1` soccer, `2` American football, `3` flag football     |
  | `description`     | Up to 255 characters                                                                    |
  | `rules_url`       | An `https://` link to the rules, up to 255 characters                                   |
  | `start_date`      | The day it starts, `2027-01-16`. It may be in the past, for a tournament under way      |
  | `format`          | `1` every team plays every other once, `2` every team plays every other home and away   |
  | `branch`          | Optional: a code from [Branches](#branches), of the ones its sport has                  |
  | `group_count`     | Optional: how many [groups](#groups) its teams are split into, `1` to `8`. `1` unless sent |
  | `yellow_card_limit` | Soccer only, optional: how many yellow cards [suspend](#suspensions) a player, `2` to `10`, or `null` for never |

- Tournaments created before `start_date` and `format` existed answer `null` in both until someone edits them.
- A soccer tournament created without `yellow_card_limit` gets `5`, and so did the ones that existed before there was one. Updating without it keeps the limit the tournament has. It can change at any time, with matches played too: the suspensions are worked out again with the new one.
- An American football tournament has no cards, so its `yellow_card_limit` is always `null`: one sent for it isn't kept. A tournament that changes to American football loses its limit, and one that changes to soccer without sending one gets `5`.
- A tournament created without `branch` has `null`, and updating without it keeps the one it has. A branch its sport doesn't have gets `400` ("En fútbol americano no hay rama mixta."). While the tournament has teams of another branch, changing it gets `400` ("El torneo ya tiene equipos de otra rama. Quítalos para poder cambiar la rama."); teams that never chose theirs don't stand in the way.
- A tournament has one group unless `group_count` says otherwise, and so do the ones that existed before there were groups. Updating without it keeps the number the tournament has. See [Groups](#groups).
- The format codes are defined in `App\Enums\TournamentFormat`, and the web app keeps the same list in `pwa/src/api/tournamentFormats.ts`: change both together, and never renumber a code, because saved tournaments keep theirs.
- `POST` answers with the new tournament under `data`, as the list returns it, so clients learn its id.
- Every tournament also has `public_token`: `null`, or what its [public link](#public-link) ends in while it is shared, and `public_suspensions`: whether that link names the suspended players. Neither is ever taken from the request.
- The league comes from the address on create and never changes: a `league_id` in the request is ignored, so a tournament can't be put in, or moved to, another league.
- Anyone else gets `403` ("Solo el responsable de la liga puede crear torneos en ella.", "… modificar sus torneos." or "… eliminar sus torneos."), before their input is checked.
- Listing the tournaments of an unknown or deleted league, or creating one in it, gets `404` ("Liga no encontrada."). An unknown or deleted tournament gets `404` ("Torneo no encontrado."), and so does a tournament whose league was deleted: nobody is left to manage it.
- A deleted tournament leaves its league's list.
- While a tournament has teams, its `sport` can't change: it gets `400` ("El torneo ya tiene equipos. Quítalos para poder cambiar el deporte."). Teams their captains deleted don't count.
- While a tournament has [fixtures](#fixtures), its `start_date`, `format` and `group_count` can't change: they get `400` ("El torneo ya tiene partidos. Elimínalos para poder cambiar el formato.", or "… el número de grupos."). Sending them as they are is fine.

### Public link

A tournament can be shared with people who have no account, such as the players' families: whoever has its link sees its matches, results and table and, in soccer, who is [suspended](#suspensions), unless the league would rather not name them. It is off until the league's responsible user turns it on.

| Endpoint                                             | Who may call it               |
|------------------------------------------------------|-------------------------------|
| `PUT /api/v1/tournaments/{id}/public-link`           | The league's responsible user |
| `DELETE /api/v1/tournaments/{id}/public-link`        | The league's responsible user |
| `PUT /api/v1/tournaments/{id}/public-suspensions`    | The league's responsible user |
| `DELETE /api/v1/tournaments/{id}/public-suspensions` | The league's responsible user |
| `GET /api/v1/public/tournaments/{token}`             | Anyone, without signing in    |

- `PUT`, with no body, shares the tournament and answers with it under `data`. Its `public_token` is 32 lower-case letters and digits, drawn at random. The web app's page for it is `/app/t/{token}`.
- A tournament that is shared already keeps its link, so asking twice never breaks the one people have.
- `DELETE` turns the link off for everyone who has it, and for good: sharing the tournament again makes a different one. It succeeds when there was none.
- Anyone signed in sees the `public_token` of a shared tournament, in its league's list, so they can pass the link on. Only the responsible user turns it on or off: anyone else gets `403` ("Solo el responsable de la liga puede compartir sus torneos."). `404` works as for [tournaments](#tournaments).

Whether the link names the suspended players is the tournament's `public_suspensions`. Soccer only:

- It is `true` in every tournament until its responsible user says otherwise, and in the ones that existed before there was a choice.
- `DELETE /api/v1/tournaments/{id}/public-suspensions`, with no body, keeps the names off the link ("El enlace público ya no muestra a los jugadores suspendidos."). `PUT` on the same address has it name them again ("El enlace público muestra a los jugadores suspendidos."). Saying either twice changes nothing.
- It can be settled before the tournament is shared, and it doesn't share it. It stays as it is when the link is turned off and when a new one is made.
- It only changes what the public link shows. Signed-in users see who is suspended as before, and players and captains get their [notices](#suspensions).
- Only the league's responsible user may: anyone else gets `403` ("Solo el responsable de la liga puede cambiar lo que muestra el enlace público."). An American football tournament gets `409` ("En este deporte no hay suspensiones por tarjetas."): it has nobody to name. `404` works as for [tournaments](#tournaments).

`GET /api/v1/public/tournaments/{token}` answers everything the page shows at once, since phones open it on a weak signal:

```json
{
  "tournament": {
    "tournament_name": "Apertura 2027",
    "sport": 1,
    "branch": 1,
    "group_count": 1,
    "description": "Torneo de liga.",
    "rules_url": "https://example.com/reglamento.pdf",
    "start_date": "2027-01-16",
    "format": 1,
    "yellow_card_limit": 5,
    "public_suspensions": true,
    "league_name": "Liga Norte",
    "timezone": "America/Mexico_City"
  },
  "fixtures": [],
  "standings": [],
  "suspended": [
    {
      "player": { "name": "Beto Ruiz" },
      "team": { "id": 7, "team_name": "Team Rex" },
      "matches": 1,
      "reasons": ["sent_off"]
    }
  ]
}
```

- `fixtures` are the tournament's matches as [`GET /tournaments/{id}/fixtures`](#fixtures) lists them, playoffs included, without `has_stats`. `standings` is its [table](#results-and-standings). In a tournament with [groups](#groups), each match and each row of the table says its `group_number`.
- `suspended` are the players who miss their team's next match, by team and then by name, as in the tournament's [stats](#scorers-and-cards), with `yellow_card_limit` to say what [suspends](#suspensions) them. Of each player it has one name and nothing else: their full name once they have a profile, and until then their account's. Their `id` isn't there, so nothing ties them to an account. It is always empty in American football, where `yellow_card_limit` is `null`.
- While the tournament's `public_suspensions` is `false`, `suspended` is empty whoever is suspended, and the API doesn't work them out. The answer still has `yellow_card_limit`, which is the tournament's rule and no player's, and `public_suspensions` itself, so a page can say that it names nobody instead of reading as nobody being suspended.
- Nothing else of the players is in it: not the [scorers and cards](#scorers-and-cards), nor the rosters. Those stay for signed-in users.
- The token opens that answer and nothing else: every other endpoint still needs a session.
- A token nobody shared, a link that was turned off, and the link of a tournament that was deleted, or whose league was, all get the same `404` ("Torneo no encontrado.").
- It shares the API's limit of 60 requests a minute, counted by IP address for callers without a session.
- Laravel answers `/app/t/...` with `X-Robots-Tag: noindex`, to ask search engines to leave public links out of their results.

### Teams in a tournament

| Endpoint                                       | Who may call it               |
|------------------------------------------------|-------------------------------|
| `GET /api/v1/tournaments/{id}/teams`           | Any signed-in user            |
| `POST /api/v1/tournaments/{id}/teams`          | The league's responsible user |
| `DELETE /api/v1/tournaments/{id}/teams/{teamId}` | The league's responsible user |
| `POST /api/v1/teams/lookup`                    | Any signed-in user            |

Only the league's responsible user puts teams in a tournament or takes them out. Captains don't sign their teams up, and aren't asked first. Anyone else gets `403` ("Solo el responsable de la liga puede agregar equipos a sus torneos." or "… quitar equipos de sus torneos."), before their input is checked.

- To find a team, `POST /api/v1/teams/lookup` with its captain's email, `{"email": "beto@example.com"}`, lists the teams they captain, by name, under `data`. It follows the rules of [finding a player](#finding-a-player-by-email): the whole email must match, nobody with that email gets `404`, and both share one limit of 10 lookups a minute. Someone who captains no team gets an empty list.
- Adding takes `team_id`. A team that doesn't exist, or was deleted, gets `400` ("Ese equipo ya no existe.").
- A team only gets into a tournament of the [sport](#sports) it plays. Another one gets `409` ("Ese equipo juega fútbol americano y este torneo es de fútbol soccer."). The lookup tells each team's `sport`.
- Nor into a tournament of another [branch](#branches): `409` ("Ese equipo es de la rama femenil y este torneo es de la rama varonil."). A team or a tournament that never chose its branch isn't held to it. The lookup tells each team's `branch`.
- A team is in a tournament at most once, but may play several. Adding one that is already in, or removing one that isn't, answers `200` and changes nothing, so doing it from two phones never causes an error.
- The list is by name. A deleted team leaves it. Each team has `group_number`: its [group](#groups) in this tournament, or `null` while it has none.
- An unknown or deleted tournament, or one whose league was deleted, gets `404` ("Torneo no encontrado.").
- While the tournament has [fixtures](#fixtures), adding or removing a team gets `409` ("El torneo ya tiene partidos. Elimínalos para poder agregar o quitar equipos.").

### Groups

| Endpoint                                              | Who may call it               |
|-------------------------------------------------------|-------------------------------|
| `PUT /api/v1/tournaments/{id}/groups`                 | The league's responsible user |
| `PUT /api/v1/tournaments/{id}/teams/{teamId}/group`   | The league's responsible user |

A tournament is played in one group unless its responsible user says otherwise: every team plays every other. That is how most are played, and the only way when there aren't enough teams to split. With more groups, set by the tournament's `group_count` (`2` to `8`), each team plays only the others of its group, each group has its own table, and the [playoffs](#playoffs) take teams from all of them. No number of teams per group is fixed: groups may be of different sizes, and each needs two teams at least.

- Groups are numbered from `1` and shown as letters: `1` is "Grupo A", `2` "Grupo B", up to "Grupo H".
- A team gets into the tournament without a group (`group_number` is `null`).
- `PUT /tournaments/{id}/groups`, with no body, draws every team into a group at random, as evenly as their number allows, and answers ("Grupos sorteados correctamente.") with the teams as [`GET /tournaments/{id}/teams`](#teams-in-a-tournament) lists them, each with its new `group_number`. Every call is a new draw, of all the teams. `App\Support\GroupDraw` shares them out.
- `PUT /tournaments/{id}/teams/{teamId}/group` takes `group_number` and puts that team in that group ("Equipo cambiado de grupo correctamente."). A number the tournament doesn't have gets `400`, and a team that isn't in the tournament `404` ("Ese equipo no está en el torneo.").
- Nobody has to draw: when the [fixtures](#fixtures) are made, the teams that still have no group are drawn into the groups with the fewest teams.
- Both need a tournament with more than one group: otherwise `409` ("El torneo es de un solo grupo. Elige cuántos grupos tiene para poder armarlos.").
- The groups stay as they are while the tournament has fixtures: both get `409` ("El torneo ya tiene partidos. Elimínalos para poder cambiar los grupos."), and so does changing `group_count` (see [Tournaments](#tournaments)).
- When a tournament's `group_count` goes down, the teams of the groups it no longer has are left without one. When it goes back to `1`, all are.
- Anyone else gets `403` ("Solo el responsable de la liga puede armar los grupos de sus torneos."). `404` works as for [tournaments](#tournaments).

### Fixtures

| Endpoint                                             | Who may call it               |
|------------------------------------------------------|-------------------------------|
| `GET /api/v1/tournaments/{id}/fixtures`              | Any signed-in user            |
| `POST /api/v1/tournaments/{id}/fixtures`             | The league's responsible user |
| `DELETE /api/v1/tournaments/{id}/fixtures`           | The league's responsible user |
| `PUT /api/v1/tournaments/{id}/fixtures/{fixtureId}`  | The league's responsible user |
| `PUT /api/v1/tournaments/{id}/fixtures/{fixtureId}/postponement` | The league's responsible user |

`POST`, with no body, makes the whole schedule from the tournament's teams, format and start date, and answers with it under `data`, as `GET` lists it:

```json
{
  "id": 21,
  "tournament_id": 11,
  "round": 1,
  "group_number": null,
  "stage": 1,
  "bracket_position": null,
  "leg": 0,
  "match_date": "2027-01-16",
  "match_time": null,
  "field_name": null,
  "moved_at": null,
  "moved_from": null,
  "postponed_at": null,
  "home_score": null,
  "away_score": null,
  "home_penalties": null,
  "away_penalties": null,
  "no_show_team_id": null,
  "has_stats": false,
  "home_team": { "id": 7, "team_name": "Team Rex" },
  "away_team": { "id": 8, "team_name": "Halcones" }
}
```

- `stage` is `1` and `leg` is `0` in these rounds. The others, `bracket_position` and the penalties belong to the [playoffs](#playoffs).
- `has_stats` says whether anyone noted the match's [scorers or cards](#scorers-and-cards).
- `moved_at` and `moved_from` say whether the match was [moved](#moved-matches), and `postponed_at` whether it is [postponed](#postponed-matches).
- Every team plays every other once, or home and away, depending on the [format](#tournaments). A team plays at most once a round. With an odd number of teams, one rests in each round. Home matches are shared out evenly. `App\Support\RoundRobin` decides who plays whom, and the order of the teams is drawn at random each time.
- In a tournament with [groups](#groups), every team plays the others of its group that way, and `group_number` says which group a match is of. It is `null` in a tournament of one group, and in the playoffs. All the groups play their first round on the same day, their second a week later, and so on: a group with fewer teams finishes sooner. The teams without a group are drawn into one first, and keep it.
- The first round is on the tournament's start date, and the others follow one week apart.
- It takes at least two teams, a start date and a format; without them it gets `409` with the reason under `message`. Deleted teams don't count.
- With groups it takes two teams for each: `409` ("El torneo necesita al menos 6 equipos para jugarse en 3 grupos: dos por grupo."). And no group may be left with fewer than two once the teams without one are drawn: `409` ("Cada grupo necesita al menos dos equipos. Mueve un equipo al Grupo B."). Nothing is drawn or made when it is refused.
- A tournament that already has fixtures keeps them: `POST` answers `200` with the ones it has. To make them again, delete them first.
- `PUT` sets when and where a match is played: `match_date` (required, any day), `match_time` (24 hours, `18:30`) and `field_name` (up to 255 characters). A time or field left out is cleared. The day and time are the ones on the clock at the field, without a time zone. The teams and the round of a match never change. It answers with the match under `data`, as the list has it, which says whether the change [moved](#moved-matches) it.
- `DELETE` removes the whole schedule, with the days, times and fields that were set. The teams keep their groups. Once any match has a [result](#results-and-standings) it gets `409` ("Ya hay resultados registrados. Quítalos para poder eliminar los partidos."), so from then on the tournament's teams, start date, format and groups are final too.
- The list goes round by round, each in the order it is played. A team its captain deleted later keeps its matches, with its name.
- Anyone else gets `403`. An unknown or deleted tournament, or one whose league was deleted, gets `404` ("Torneo no encontrado."), and so does a match that isn't in the tournament ("Partido no encontrado.").

### Results and standings

| Endpoint                                                    | Who may call it               |
|-------------------------------------------------------------|-------------------------------|
| `PUT /api/v1/tournaments/{id}/fixtures/{fixtureId}/result`    | The league's responsible user |
| `DELETE /api/v1/tournaments/{id}/fixtures/{fixtureId}/result` | The league's responsible user |
| `GET /api/v1/tournaments/{id}/standings`                    | Any signed-in user            |

- `PUT` records how a match ended, or corrects it. It takes either `home_score` and `away_score` (0 to 99 each), or `no_show_team_id`, the team that didn't show up, which loses 3-0 in soccer and 1-0 in American football (see [Sports](#sports)). The fixture then has both scores, and `no_show_team_id` when there is one.
- `DELETE` leaves the match without a result, e.g. when it was meant for another one. It succeeds when there was none.
- A match's [scorers and cards](#scorers-and-cards) follow its result: taking the result back, or recording a no-show, removes them, and a corrected score can't be lower than what a team's players have noted. That gets `409` ("Los jugadores de Team Rex tienen registrados más goles que ese marcador. Corrige primero quién anotó.").
- A result can be recorded on any day, and changing a match's day, time or field keeps it.
- A [postponed](#postponed-matches) match takes no result until it has a day again: `PUT` gets `409` ("El partido está pospuesto. Reprográmalo antes de registrar su resultado.").
- `403` and `404` work as for [fixtures](#fixtures).

`standings` lists every team in the schedule, first to last, even before its first result. Without a schedule it is empty:

```json
{
  "position": 1,
  "group_number": null,
  "team": { "id": 7, "team_name": "Team Rex" },
  "played": 3, "won": 2, "drawn": 1, "lost": 0,
  "score_for": 8, "score_against": 3, "score_difference": 5,
  "points": 7
}
```

- A win gives 3 points in soccer and 2 in American football, and a draw 1 (see [Sports](#sports)). Teams go by points, then by `score_difference`, then by `score_for`.
- `score_for`, `score_against` and `score_difference` count what the sport scores: goals in soccer, points in American football. The difference is what a team scored less what it let in.
- Teams level on all three go by the same measures in the matches between them alone. Any still level share their `position`, and are listed by name.
- A tournament with [groups](#groups) has a table for each: the rows of group A first, then group B's, and so on, each with its `group_number` and its `position` within its group, from `1`. The tie-breakers work inside each group. In a tournament of one group `group_number` is `null`.
- It is worked out from the results each time, by `App\Support\Standings`. The [playoffs](#playoffs) don't count for it.

### Scorers and cards

Noting who scored, and who was shown a card, is optional. A result never needs it, and it can be added, corrected or taken back at any time after the result.

| Endpoint                                                   | Who may call it               |
|------------------------------------------------------------|-------------------------------|
| `GET /api/v1/tournaments/{id}/fixtures/{fixtureId}/stats`  | Any signed-in user            |
| `PUT /api/v1/tournaments/{id}/fixtures/{fixtureId}/stats`  | The league's responsible user |
| `GET /api/v1/tournaments/{id}/stats`                       | Any signed-in user            |

`PUT` takes the whole match at once, under `players`, and replaces what was noted before. An empty list takes it all back:

```json
{
  "players": [
    { "team_id": 7, "user_id": 12, "scores": 2, "yellow_cards": 1, "red_card": false },
    { "team_id": 8, "user_id": 31, "yellow_cards": 2, "red_card": true }
  ]
}
```

| Field          | Required | Rules                                                                 |
|----------------|----------|-----------------------------------------------------------------------|
| `team_id`      | Yes      | One of the match's two teams                                          |
| `user_id`      | Yes      | A player of that team. Each player goes once                          |
| `scores`       | No       | 0 to 99: goals in soccer, points in American football                 |
| `yellow_cards` | No       | 0 to 2. Soccer only                                                   |
| `red_card`     | No       | `true` or `false`. Soccer only                                        |

- The match needs a result first: without one it gets `409` ("Registra primero el resultado del partido."), and so does a match a team didn't show up to ("Este partido no se jugó: no hay nada que registrar de sus jugadores.").
- A team's players can't add up to more than the team scored: `400` ("Team Rex anotó 3 en el partido: sus jugadores no pueden sumar más goles."). They may add up to less, which is how an own goal is left with nobody.
- Only the players in a team's roster can be noted. A player dropped from the team later keeps what was noted, and can still be sent with it.
- A line with nothing in it isn't kept. Cards sent for American football are ignored.
- `red_card` is for a red card shown directly. A player sent off for a second yellow card is noted with `yellow_cards: 2` alone, and one shown a yellow card and later a direct red, with both. The lists count them as they were noted.
- Anyone but the league's responsible user gets `403` ("Solo el responsable de la liga puede registrar los goleadores de sus torneos.", or "los anotadores" in American football). `404` works as for [fixtures](#fixtures).

`PUT` answers with the match as `GET` on the same address gives it, home team first, each team's players by name:

```json
{
  "fixture_id": 21,
  "teams": [
    {
      "id": 7,
      "team_name": "Team Rex",
      "players": [
        {
          "id": 12, "name": "Ana López", "first_name": "Ana", "last_name": "López",
          "scores": 2, "yellow_cards": 1, "red_card": false, "suspended": false
        }
      ]
    },
    { "id": 8, "team_name": "Halcones", "players": [] }
  ]
}
```

- The league's responsible user gets every player in both rosters, the ones with nothing noted too, to pick from. Anyone else gets only the players with something noted.
- Players go by the names in their profile, never by their email.
- `suspended` says whether the player had to miss this match (see [Suspensions](#suspensions)). They can be noted all the same: the API doesn't know who was on the field, and it shows whoever notes the match that someone played who shouldn't have. It is always `false` in American football.

`GET /api/v1/tournaments/{id}/stats` adds up the whole tournament, playoffs included:

```json
{
  "scorers": [
    {
      "position": 1,
      "player": { "id": 12, "name": "Ana López", "first_name": "Ana", "last_name": "López" },
      "team": { "id": 7, "team_name": "Team Rex" },
      "scores": 5
    }
  ],
  "cards": [
    {
      "player": { "id": 31, "name": "Beto Ruiz", "first_name": "Beto", "last_name": "Ruiz" },
      "team": { "id": 8, "team_name": "Halcones" },
      "yellow_cards": 3,
      "red_cards": 1
    }
  ],
  "suspended": [
    {
      "player": { "id": 31, "name": "Beto Ruiz", "first_name": "Beto", "last_name": "Ruiz" },
      "team": { "id": 8, "team_name": "Halcones" },
      "matches": 1,
      "reasons": ["sent_off"]
    }
  ]
}
```

- `scorers` go by what they scored, then by name. Players level on it share their `position`.
- `cards` go by red cards, then by yellow ones, then by name. `red_cards` counts the direct ones. It is always empty in American football.
- Only the matches where somebody noted the players count, so the lists can hold less than the standings' totals.
- A player who was noted with two teams of the tournament is listed once for each.
- `suspended` are the players who miss their team's next match, by team and then by name (see [Suspensions](#suspensions)). It is always empty in American football.
- All of it is worked out each time, by `App\Support\PlayerStats`.

### Suspensions

Soccer only. In a soccer tournament, the cards [noted in its matches](#scorers-and-cards) say who has to miss their team's next match. American football has no cards, so nobody is ever suspended in it: its lists are always empty and its tournaments have no limit.

| Why                                          | `reasons`      | Matches missed |
|----------------------------------------------|----------------|----------------|
| Sent off: a direct red card, or two yellow cards in a match | `sent_off`     | 1              |
| Reached the tournament's `yellow_card_limit` over several matches | `yellow_cards` | 1, and 1 more each time the limit is reached again |

- The limit is the tournament's own `yellow_card_limit` ([Tournaments](#tournaments)): `5` unless its responsible user picks another, and with `null` yellow cards never add up to a suspension.
- Only a single yellow card in a match counts towards the limit. The two of a player sent off for them don't; the one shown before a direct red card does.
- A player with two reasons at once (the yellow card that reaches the limit, then a direct red) misses two matches: `matches` is `2`, and `reasons` has both.
- The count of yellow cards starts again when a team gets to the [playoffs](#playoffs). A match still to be missed is missed there.
- A suspension is for the tournament it was earned in, and for the team the player was noted with.
- A match is missed once the team's next match, in the order they are played, has a result: a match the rival didn't show up to counts, a [postponed](#postponed-matches) one doesn't until it is played. The API doesn't know who was on the field, so it never refuses a result or a player's goals because of a suspension: it tells who should sit out, and marks them in the match (`suspended`).
- Only the cards somebody noted count. Noting them is optional, so a tournament where nobody does has no suspensions.
- A player dropped from their team isn't listed, nor is a team with no match left to play in the tournament.
- Nothing is stored: `App\Support\Suspensions` works them out each time, so correcting a match's cards or results, or the limit, corrects them too.

| Endpoint                              | Who may call it    |
|---------------------------------------|--------------------|
| `GET /api/v1/tournaments/{id}/stats`  | Any signed-in user |
| `GET /api/v1/teams/{id}/suspensions`  | Any signed-in user |
| `GET /api/v1/user/suspensions`        | Any signed-in user, for their own and their teams' players' |
| `GET /api/v1/public/tournaments/{token}` | Anyone with the tournament's [public link](#public-link), by name alone, unless the tournament keeps them off it |

The tournament's list is the `suspended` of its [stats](#scorers-and-cards). `GET /api/v1/teams/{id}/suspensions` is the same for one team, in every tournament where it has a match left to play, by tournament and then by name:

```json
[
  {
    "tournament": { "id": 11, "league_id": 3, "tournament_name": "Apertura 2027" },
    "player": { "id": 31, "name": "Beto Ruiz", "first_name": "Beto", "last_name": "Ruiz" },
    "matches": 1,
    "reasons": ["sent_off"]
  }
]
```

- A team with nobody suspended gets an empty list, as every American football team does. One that doesn't exist, or was deleted, gets `404` ("No se encontró el equipo.").
- A tournament that was deleted, or whose league was, isn't listed.

`GET /api/v1/user/suspensions` is what the signed-in user has to be told: the matches they have to miss as a player, and the ones the players of the teams they captain do, in every tournament where one of those teams has a match left to play. By tournament, then by team and by name:

```json
[
  {
    "tournament": { "id": 11, "league_id": 3, "tournament_name": "Apertura 2027" },
    "team": { "id": 7, "team_name": "Team Rex" },
    "player": { "id": 31, "name": "Beto Ruiz", "first_name": "Beto", "last_name": "Ruiz" },
    "matches": 1,
    "reasons": ["sent_off"],
    "fixture_id": 21,
    "own": false
  }
]
```

- `own` is `true` for the user's own suspension, and `false` for a player's of a team they captain. `player` is who is suspended, either way.
- `fixture_id` is the match where they earned the latest of those matches. It tells one suspension from the next: it stays the same while a suspension of two matches goes down to one, and changes when the player is suspended again for another match's cards. The web app uses it to tell them once of each.
- A captain gets a row for each suspended player of their teams. One who also plays, and is suspended, gets their own once, as `own`.
- A player who isn't the captain is told of nobody else, and neither is a league's responsible user: the team's and the tournament's lists are for that.
- A player who plays on two teams gets a row for each one they are suspended with.
- It is empty for anyone with nothing to be told, and always for the players and captains of American football.

### Playoffs

| Endpoint                                   | Who may call it               |
|--------------------------------------------|-------------------------------|
| `POST /api/v1/tournaments/{id}/playoffs`   | The league's responsible user |
| `DELETE /api/v1/tournaments/{id}/playoffs` | The league's responsible user |

The knockout rounds after the regular ones: the "liguilla" in soccer and the "postemporada" in American football. The messages below say "liguilla"; an American football tournament gets them with "postemporada". `POST` says how they are played, and answers with the whole schedule under `data`:

| Field         | Required | What it sets                                                                                   |
|---------------|----------|------------------------------------------------------------------------------------------------|
| `teams`       | Yes      | How many teams go on: `2`, `4`, `8` or `16`                                                    |
| `legs`        | No       | The matches in each tie before the final: `1` (the default) or `2`, a first and a second leg   |
| `final_legs`  | No       | The matches in the final: `1` (the default) or `2`                                             |
| `third_place` | No       | `true` for the teams that lose the semifinals to play for third place. It needs 4 teams or more |

Their matches are [fixtures](#fixtures) like any other: they are listed, moved and given results at the same addresses. These fields tell them apart:

| `stage` | Round                         |
|---------|-------------------------------|
| `1`     | Regular rounds                |
| `2`     | Round of 16                   |
| `3`     | Quarterfinals                 |
| `4`     | Semifinals                    |
| `5`     | Final                         |
| `6`     | Match for third place         |

`bracket_position` is the tie's place in its stage, from 1: the winners of ties 1 and 2 play tie 1 of the next stage, and so on. `leg` is `0` when the tie is one match; in a tie of two matches it is `1` for the first and `2` for the second.

- Every regular match needs a result first, and there must be enough teams; otherwise it gets `409` with the reason under `message`.
- The first teams in the standings go on. The order of teams that share a position is drawn at random. A deleted team leaves its place to the next one.
- In a tournament with [groups](#groups), the first of every group go on before any second, the seconds before any third, and so on, until there are as many as `teams` asks for. Teams that finished in the same place of different groups are ordered by what they got per match played, since groups may not have as many teams: points, then `score_difference`, then `score_for`. So when not all the seconds fit, say, the best of them go on. Any still level are drawn. `teams` isn't tied to the number of groups: three groups can send four teams, the three firsts and the best second. `App\Support\Qualifiers` orders them.
- The best plays the worst, and the best two can only meet in the final. `App\Support\Playoffs` lays them out. With groups, two teams of the same group are kept from meeting in the first stage whenever swapping one with another that finished in its place allows it.
- A tie of one match is played at the better-placed team's home. In a tie of two, the first leg is at the worse-placed team's home and the second, a week later, at the better one's. Both are in the same `round`.
- The first stage is a week after the last regular match, and each stage after that a week after the last match of the one before. All can be moved.
- The matches of the next stage are made once both their teams are known. If a result is corrected their teams change with it, and if one is taken back they go. So `PUT` and `DELETE` of a playoff result answer with all the playoff matches under `data`.
- In soccer a draw also needs `home_penalties` and `away_penalties` (0 to 99, and different). With any other score they are ignored. In American football there are no penalties: a draw gets `400` ("En la postemporada no puede haber empate: escribe el marcador con el tiempo extra."). A team that doesn't show up loses as in the regular rounds.
- A result can't change once the next match has one: `409` ("El siguiente partido de la liguilla ya tiene resultado. Quítalo para poder cambiar este."). Regular results can't change while there are playoffs (`409`).
- A tournament that already has playoffs keeps them as they are: `POST` answers `200` with the schedule, whatever it asks for.
- `DELETE` removes them, unless one of their matches has a result (`409`). It succeeds when there are none.

A tie of two matches is won by the team that scores more over both:

- The first leg can end in a draw. It takes no penalties.
- The second leg needs the first one's result before its own: `409` ("Registra primero el resultado del partido de ida."). And the first can't change once the second has one: `409` ("El partido de vuelta ya tiene resultado. Quítalo para poder cambiar el de ida.").
- When the second leg leaves the tie level, soccer needs its penalties, which are kept with the second leg ("El marcador global no puede quedar empatado: escribe los penales."), and American football refuses the score ("El marcador global no puede quedar empatado: escribe el marcador con el tiempo extra."). The score of the second leg alone doesn't matter: it can be a draw when the first one wasn't.
- A team that doesn't show up loses that match by its sport's score, which counts like any other. If that leaves the tie level after the second leg, the team that did show up wins it.

The match for third place:

- It is made when both semifinals are decided, between the teams that lost them, at the better-placed one's home and on the day of the final. It is always one match, and can't end in a draw.
- Its `round` is the one before the final's, so it is listed first.
- Like the final, it follows the semifinals: it changes or goes with their results, and they can't change once it has one: `409` ("El partido por el tercer lugar ya tiene resultado. Quítalo para poder cambiar este.").
- Without semifinals nobody can play it: `third_place` with `teams: 2` gets `400`.

### Moved matches

A match that changes day, time or field says so, for its teams to find out: wherever it is listed, and in a list of its own for the players and captains it concerns.

| Endpoint                            | Who may call it    |
|-------------------------------------|--------------------|
| `GET /api/v1/user/moved-fixtures`   | Any signed-in user |

Every match has two fields for it, `null` while it is where it always was:

```json
{
  "match_date": "2027-01-17",
  "match_time": "20:00",
  "field_name": "Cancha 1",
  "moved_at": "2027-01-10T15:00:00.000000Z",
  "moved_from": { "match_date": "2027-01-16", "match_time": "18:30", "field_name": "Cancha 2" }
}
```

- A match moves when [`PUT /tournaments/{id}/fixtures/{fixtureId}`](#fixtures) changes something it already had: its day, or a time or field that were set.
- Giving a match its time or its field for the first time completes the schedule, and moves nothing. Nor does saving it as it is, or changing a match that already has a result.
- `moved_from` is where it was just before its last move, and `moved_at` when that was, in UTC. Moving it again replaces both.
- Putting it back exactly where `moved_from` says takes the notice away: both go back to `null`.
- Neither is taken from a request. `App\Models\Fixture::noteMove` decides.

`GET /api/v1/user/moved-fixtures` lists the moved and the [postponed](#postponed-matches) matches of the teams the signed-in user captains or plays on, the latest change first, each as [a team's matches](#a-teams-matches) come, with its tournament:

- Only the ones still to be played: a match with a result is left out, and so is a moved one whose day passed. A postponed match stays whenever its day was, until it is played.
- Which day it is depends on where the field is: a moved match is listed until its day ends [on the clock of its league](#today-at-the-field), to the minute. Each comes with that `timezone` in its `tournament`, because a copy a device saved the day before still has the ones that have passed since, and the device leaves those out by the same clock.
- Teams the user was dropped from, deleted teams, and matches of deleted tournaments or leagues are left out. At most 50 are listed.
- Whoever moved or postponed the match is not told, unless they play in it.
- The API doesn't keep who has seen which: the web app remembers it on the device. Nothing is sent by email or as a push notification.

### Postponed matches

A match that won't be played on its day, and has no new one yet (it rained, the field is closed), is postponed: it leaves the calendar without leaving the schedule, and its teams are told.

| Endpoint                                                         | Who may call it               |
|------------------------------------------------------------------|-------------------------------|
| `PUT /api/v1/tournaments/{id}/fixtures/{fixtureId}/postponement` | The league's responsible user |

It takes no body, and answers with the match under `data`, as the list has it:

```json
{
  "match_date": "2027-01-16",
  "match_time": "18:30",
  "field_name": "Cancha 2",
  "postponed_at": "2027-01-10T15:00:00.000000Z"
}
```

- `postponed_at` is when it was postponed, in UTC, and `null` in any other match. It is never taken from a request.
- A postponed match keeps the day, time and field it had: they say when it was going to be played, and nobody should go by them. It stays in its round.
- Postponing a match that already is succeeds and changes nothing. One with a result was played, and gets `409` ("El partido ya tiene resultado. Quítalo para poder posponerlo.").
- [`PUT /tournaments/{id}/fixtures/{fixtureId}`](#fixtures) is what ends it, by giving the match its day again. With a new day it counts as [moved](#moved-matches) from the one it had, so its teams are told again. With the day it had, it is played as it was going to be, and there is nothing left to tell.
- It takes no [result](#results-and-standings) while it is postponed, so the [playoffs](#playoffs), which need every result of the regular rounds, wait for it.
- A playoff match can be postponed too.
- Its teams' players and captains find it in [`GET /user/moved-fixtures`](#moved-matches) until it is played.
- `403` and `404` work as for [fixtures](#fixtures).

### A team's matches

| Endpoint                           | Who may call it    |
|------------------------------------|--------------------|
| `GET /api/v1/teams/{id}/fixtures`  | Any signed-in user |

Every match of a team, at home and away, in all the tournaments it is in: so its players see when they play without opening each schedule. Each is a match as [fixtures](#fixtures) lists it, result included but without `has_stats`, plus its tournament:

```json
{
  "id": 21,
  "tournament_id": 11,
  "round": 1,
  "group_number": null,
  "stage": 1,
  "bracket_position": null,
  "leg": 0,
  "match_date": "2027-01-16",
  "match_time": "18:30",
  "field_name": "Cancha 2",
  "moved_at": null,
  "moved_from": null,
  "postponed_at": null,
  "home_score": null,
  "away_score": null,
  "home_penalties": null,
  "away_penalties": null,
  "no_show_team_id": null,
  "home_team": { "id": 7, "team_name": "Team Rex" },
  "away_team": { "id": 8, "team_name": "Halcones" },
  "tournament": { "id": 11, "league_id": 3, "tournament_name": "Apertura 2027", "sport": 1, "timezone": "America/Mexico_City" }
}
```

- `tournament.timezone` is the [time zone of its league](#leagues), which says [which day it is at the field](#today-at-the-field): a team can play in leagues of two time zones, so each match says its own.

- They come in the order they are played, whatever their tournament: by day, then by time, with the ones without a time last in their day.
- Regular and [playoff](#playoffs) matches are listed alike; a playoff match appears once both its teams are known. In a tie of two matches, each is listed on its own.
- A tournament that was deleted, or whose league was, takes its matches with it. A rival deleted later keeps its name.
- A team without matches gets an empty list. One that doesn't exist, or was deleted, gets `404` ("No se encontró el equipo.").

### A team's calendar

| Endpoint                                        | Who may call it            |
|-------------------------------------------------|----------------------------|
| `PUT /api/v1/teams/{id}/calendar`               | The team's captain         |
| `DELETE /api/v1/teams/{id}/calendar`            | The team's captain         |
| `GET /api/v1/public/teams/{token}/calendar.ics` | Anyone, without signing in |

A team's [matches](#a-teams-matches) as a calendar that a phone's calendar subscribes to (iCalendar, `text/calendar`): they show there with the rest of the person's day, and a match that moves, moves there too. Calendars can't sign in, so the address ends in a token, and **whoever has the address reads the team's matches**, like a tournament's [public link](#public-link).

Turning it on and off:

- `PUT` turns it on and answers `200` ("Calendario activado correctamente.") with the team, which now has a `calendar_token`: 32 lower-case letters and digits. A calendar that was on keeps its address, so asking twice, or from two phones, never breaks the one people already added.
- `DELETE` turns it off for everyone who added it and answers `200` ("Calendario desactivado correctamente.") with the team, whose `calendar_token` is `null`. It succeeds when it was already off. Turning it on again makes a new address: that is how a captain takes it back from someone who should no longer have it, such as a player who left.
- Anyone but the captain gets `403` ("Solo el capitán puede activar o desactivar el calendario del equipo."). A team that doesn't exist, or was deleted, gets `404` ("No se encontró el equipo.").
- A team that is [handed over](#handing-a-team-over) keeps its calendar, and its new captain decides from then on. Deleting the team ends it.

Who is told the address: `GET /api/v1/teams/{id}` includes `calendar_token` (`null` while it is off) for the team's captain and its players, and so does the answer to creating a team. Nobody else gets the field, and lists of teams never have it.

The calendar itself:

- One event per match, in the order they are played. Each keeps its `UID` for good (`partido-21@` and the host of `APP_URL`), so a calendar sees a match that moved as the same event at its new time.
- A match with a time starts then and lasts what its sport's matches usually do: two hours of soccer, three of American football, an hour and a half of flag football. One without a time takes the whole day.
- Times are the ones on the clock at the field, in the [time zone of the match's league](#leagues), and the calendar tells each as the instant it is (`DTSTART:20270117T003000Z` for 18:30 in a league of the centre), which every calendar shows right wherever its owner is. A team that plays in leagues of two time zones gets each match in its own. The calendar says no time zone of its own.
- It is called by the home team first, as the app does: "Team Rex vs. Halcones", then "Team Rex 2 – 1 Halcones" once it has a result, with the penalties when it came to them ("Team Rex 1 (4) – (3) 1 Halcones").
- Its place is the field, and its description which match it is: "Jornada 1 · Apertura 2027", "Jornada 1 · Grupo B · Apertura 2027" in a tournament with [groups](#groups), or "Semifinales, vuelta · Apertura 2027". When a team didn't show up it says so.
- A [postponed](#postponed-matches) match stays on the day it had as "Pospuesto: Team Rex vs. Halcones", says that it has no new day yet, and takes up nobody's time. It goes back to normal once it is given a day.
- The same matches as [a team's matches](#a-teams-matches): a tournament or league that was deleted takes its matches with it, and a rival deleted later keeps its name.
- An address nobody has, one that was turned off, and one of a deleted team get `404` ("Calendario no encontrado.").
- It is sent with `Cache-Control: private, no-cache` and `X-Robots-Tag: noindex`, and counts against the API's limit of 60 requests a minute per IP address.

Calendars read it again when they choose to. It asks for once an hour (`REFRESH-INTERVAL`), which they are free to ignore: Google Calendar can take a day or more. A match moved for tomorrow may not have moved there yet, which is what the app's [notices](#moved-matches) are for.

## Tests

The suite runs against an in-memory SQLite database (see `phpunit.xml`).

```bash
composer test            # run the suite
composer test:coverage   # run it with coverage; fails below 80% (needs pcov or Xdebug)
```

- `tests/Unit`: unit tests (models and other isolated classes)
- `tests/Feature`: HTTP tests of the API

## Web app

`pwa/` is Montana's web app: Vue 3, Vue Router, Pinia and Vite. It is built for phones first and for the weak mobile signal found at most league venues, so it keeps working when the connection is slow or gone.

It runs in the browser and is not meant to be installed: Montana will have its own iOS and Android apps. It has no web app manifest, so browsers don't offer to install it; don't add one, or an install prompt. Its service worker only keeps it working without signal. The `pwa/` folder and the **PWA** CI check keep their original names.

### Development

Run the API, then the app's dev server in a second terminal:

```bash
php artisan serve        # API on http://127.0.0.1:8000

cd pwa
npm ci
npm run dev              # app on http://localhost:5173/app/
```

The dev server forwards `/api` and `/up` to the API. To point it somewhere else, copy `pwa/.env.example` to `pwa/.env.local` and change `VITE_API_PROXY`.

| Command                 | What it does                                                    |
|-------------------------|-----------------------------------------------------------------|
| `npm run dev`           | Dev server with hot reload                                      |
| `npm run build`         | Production build into `public/app` (not committed)              |
| `npm test`              | Unit and component tests (Vitest)                               |
| `npm run test:coverage` | Tests with coverage; fails below 80%                            |
| `npm run lint`          | ESLint                                                          |
| `npm run type-check`    | TypeScript check (`vue-tsc`)                                    |
| `npm run size`          | Fails if the initial download goes over 100 KB gzip             |
| `npm run format`        | Format with Prettier (`format:check` only checks)               |

After `npm run build`, `php artisan serve` also serves the built app at `http://127.0.0.1:8000/app/`, as production does. The root `server.php` makes PHP's built-in server route `/app/...` addresses the way Apache and nginx do.

### Screens

| Address                 | Who        | What it shows                                                                                   |
|-------------------------|------------|-------------------------------------------------------------------------------------------------|
| `/app/welcome`          | Visitors   | What Montana is, with links to create an account or sign in. Visitors opening `/app/` land here. |
| `/app/login`            | Visitors   | Sign in                                                                                         |
| `/app/register`         | Visitors   | Create an account                                                                               |
| `/app/t/{token}`        | Anyone with the link | A shared tournament, without signing in: what it is, its branch and its groups when it has them, its table and its matches round by round, playoffs first, with the champion once there is one, and what changed in the ones that were moved or postponed (`GET /public/tournaments/{token}`). A tournament with groups has a table for each, and each match says its group. A soccer tournament also says what suspends a player ("Suspensiones: un partido por expulsión, y uno cada 5 amarillas acumuladas.") and, while somebody is suspended, lists them under "Suspendidos" between the table and the matches, each with their name, team, and how many matches and why. One whose league keeps the names off the link says "Esta página no muestra quiénes están suspendidos." under the rule instead, and lists nobody. An American football one shows none of it. Nothing can be changed from it, and it shows nothing else of the players. It is saved on the device like any screen, so it opens without signal. Once the link is turned off it says so, and the saved copy is forgotten |
| `/app/password/forgot`  | Anyone     | Ask for an email with a link to choose a new password (`POST /password/forgot`)                 |
| `/app/password/reset`   | Anyone with the link | Choose the new password (`POST /password/reset`). If that account is signed in on the device, it signs in again and keeps its unsent changes; another account stays signed in |
| `/app/`                 | Signed in  | Home: greeting (`GET /user`). Someone invited to play on a team sees an "Invitaciones" card first (`GET /user/invitations`): each team with its sport, its branch and who captains it, a link to look at it, and "Aceptar" and "Rechazar" (`PUT` and `DELETE /user/invitations/{teamId}`). Answering needs a connection and is never left waiting to be sent; once accepted, the team is among the ones they play on. Then an "Avisos" card with what they have to find out first. A soccer player who has to miss a match for their cards is told so (`GET /user/suspensions`): the team, how many matches and why ("Suspensión: 1 partido · expulsión"), and the tournament, which opens its lists. A captain is told the same way of each player of their teams who misses the next match, by the player's name ("Se pierde el próximo partido de Team Rex en el torneo."). After those come the matches of the user's teams that were moved or postponed (`GET /user/moved-fixtures`): what changed ("Cambió de día y hora", or "Pospuesto"), where it is now ("Por reprogramar" while it is postponed) and where it was. Each notice has an "Entendido" button that puts it away on this device: a moved match comes back when it moves again, a suspension when the player is suspended again, and a suspension that is over goes away by itself. With nothing to tell, the card isn't there. Nobody in American football gets a notice of a suspension, player or captain: that sport has no cards. Below, the teams the user captains (`GET /teams`), the teams they play on (`GET /user/teams`) and the leagues (`GET /leagues`). Each team and league opens its page. A team or league being created or changed shows as "Por enviar" until the API has it. Users without a profile are asked to complete it; the others can edit it |
| `/app/profile`          | Signed in  | The user's profile: names, birth date, phone, gender, blood type and state (`POST /user/profile`), with or without signal. It opens filled in with the saved profile, and home shows a profile waiting to be sent as "Por enviar" |
| `/app/account`          | Signed in  | The user's account, opened from "Tu cuenta" at home. "Tus datos" has the account's name and email (`PUT /user`): a new name is saved as it is, and a new email asks for the password first; afterwards it says which email signs in from then on, and the device keeps the account's saved data and unsent changes under it. "Cambiar contraseña" asks for the one they have and the new one twice (`PUT /user/password`); the device stays signed in, and the others are signed out. "Eliminar cuenta" says what goes and that it can't be undone, then asks for the password to confirm (`DELETE /user`). Afterwards nothing of the account stays on the device, and the welcome page says "Tu cuenta fue eliminada." Someone who captains teams or is responsible for leagues gets the list of them instead, each with a link, to delete them first; someone with changes still to be sent is asked to wait for them. All of it needs a connection: a password is never left waiting on the device |
| `/app/teams/new`        | Signed in  | Create a team, which the user captains: its name, sport, branch ("Rama": "Varonil" or "Femenil", and "Mixta" in flag football) and foundation date (`POST /teams`), with or without signal |
| `/app/teams/{id}`       | Signed in  | A team: its sport, branch, foundation date and its players by name, in alphabetical order (`GET /teams/{id}` and `GET /teams/{id}/members`). Only the captain and the team's players see the players. They also get a "Calendario" card, between the matches and the players: the captain turns the team's [calendar](#a-teams-calendar) on ("Activar calendario") and off ("Desactivar calendario", after asking), which needs a connection and is never queued; while it is on, the captain and the players get "Agregar a mi calendario" (a `webcal://` link, which iPhones and computers open in their calendar), "Agregar a Google Calendar" (Google's page for adding a calendar by its address) and "Copiar enlace". A player whose team has none is told the captain can turn it on. Above them are the team's matches in all its tournaments (`GET /teams/{id}/fixtures`), for anyone signed in: the next one with its day, time and field, then three of the ones after it and three of the ones behind it, with how each went for the team ("Victoria", "Empate", "Derrota") or "Falta el resultado", and a button to see the rest. A match of a two-legged tie says which it is ("Semifinales, ida"). One still to be played that was moved says what changed and where it was ("Cambió de día. Antes: sábado, 16 de enero · 18:30"). The postponed ones are listed apart, under "Pospuestos", with the day they had: they are never the next match. Each opens its tournament's schedule. Only the API lists them, so the screen says when changes to matches are waiting to be sent, and refreshes once they are. A soccer team with players who miss its next match for their cards lists them under "Suspendidos", each with how many matches and why ("1 partido · expulsión") and the tournament it is in, which opens its lists (`GET /teams/{id}/suspensions`); an American football team is never asked for them. The captain can invite a player found by their email (`POST /users/lookup`, which needs a connection, then `POST /teams/{id}/invitations`) and remove a player, and a player can leave the team (`POST /teams/members/drop`). The ones invited who haven't answered are listed apart, under "Invitaciones sin responder" (`GET /teams/{id}/invitations`, for the captain alone), each with a way to take the invitation back (`DELETE /teams/{id}/invitations/{userId}`): they are not players until they accept. A captain who finds their own email joins at once, with nobody to ask. Inviting, taking back and removing work with or without signal: an invitation waiting to be sent shows as "Por enviar". The captain can also edit the team from here |
| `/app/teams/{id}/edit`  | The team's captain | Change a team's name, sport, branch and foundation date (`PUT /teams/{id}`) or delete it, after confirming (`DELETE /teams/{id}`), with or without signal. Anyone else is told that only the captain can. The captain can also hand the team over (`PUT /teams/{id}/captain`): they pick the new captain among its players, by name, and confirm. That needs a connection and is never left waiting to be sent, and while other changes are waiting it asks to let them go first. Afterwards the screen says who captains the team now, and the team is no longer among the ones the user captains. A team made before there were branches is asked for one when it is edited |
| `/app/leagues/new`      | Signed in  | Create a league, which the user becomes responsible for: its name, address and coordinates, pasted as maps apps copy them, with a link to check them on the map, and its time zone ("Zona horaria"), which starts as the one the device is in when that is one of Mexico's (`POST /leagues`), with or without signal |
| `/app/leagues/{id}`     | Signed in  | A league: address, a map link, its time zone ("Zona horaria: Centro"), and its tournaments with their sport, branch, start date, format, groups when there is more than one, and rules (`GET /leagues/{id}/tournaments`). Each tournament opens its teams and fixtures. The league's responsible user can edit the league, and create and edit its tournaments, from here. A tournament being created or changed shows as "Por enviar", and one being deleted is gone, until the API has the change |
| `/app/leagues/{id}/edit` | The league's responsible user | Change a league, its time zone included (`PUT /leagues/{id}`), or delete it, after confirming (`DELETE /leagues/{id}`), with or without signal. Anyone else is told that only the responsible user can |
| `/app/leagues/{id}/tournaments/new` | The league's responsible user | Create a tournament in the league: its name, sport, branch, a description, its start date and format, how many groups it is played in, and an `https://` link to its rules (`POST /leagues/{id}/tournaments`), with or without signal. "Grupos" starts at "Un solo grupo", where every team plays every other, and goes up to 8. A soccer tournament is also asked how many yellow cards suspend a player ("Amarillas para suspender": 2 to 10, five unless changed, or "Nunca"); an American football one isn't, and nothing is sent for it |
| `/app/leagues/{id}/tournaments/{tournamentId}` | Signed in | A tournament: its description, sport, branch, start date, format, groups when there is more than one, rules and teams by name (`GET /tournaments/{id}/teams`). A soccer one says what suspends a player ("Suspensiones: un partido por expulsión, y uno cada 5 amarillas acumuladas."). The league's responsible user can add a team found by its captain's email (`POST /teams/lookup`, which needs a connection, then `POST /tournaments/{id}/teams`) and remove one, after confirming (`DELETE /tournaments/{id}/teams/{teamId}`). A team found that plays another sport, or is of another branch, says so and can't be added. Adding and removing work with or without signal: a team waiting to be added shows as "Por enviar". A tournament of more than one group has a "Grupos" card: each group with its teams, and the teams that have none yet under "Sin grupo". The responsible user has Montana draw them ("Sortear grupos", or "Sortear de nuevo" after confirming; `PUT /tournaments/{id}/groups`), which needs a connection and waits for any change still to be sent, and moves a team with the list beside its name (`PUT /tournaments/{id}/teams/{teamId}/group`), with or without signal. Once the tournament has fixtures it opens them, the standings and the scorers, and its teams and groups can't change. The responsible user can create its public link and turn it off, after confirming (`PUT` and `DELETE /tournaments/{id}/public-link`), with or without signal: only the API makes the link, so without signal it appears once it returns. While the tournament is shared, anyone looking at it can copy the link or send it with the phone's share sheet. The card says what the link shows of the players: in soccer, the names of the ones who are suspended; in American football, nothing. In soccer the responsible user also has a box, "Mostrar en el enlace quiénes están suspendidos", checked until they say otherwise (`PUT` and `DELETE /tournaments/{id}/public-suspensions`). It is there before the link is created and after, and works with or without signal; unchecked, the card says "No muestra a los jugadores, tampoco a quienes están suspendidos." |
| `/app/leagues/{id}/tournaments/{tournamentId}/fixtures` | Signed in | A tournament's matches, round by round, with their results and the team that rests in each (`GET /tournaments/{id}/fixtures`). In a tournament with groups each match says its group ("Grupo A"). A match still to be played that was moved says what changed and where it was. A postponed one says "Por reprogramar" in place of its day, and when it was going to be played; the responsible user gets "Reprogramar" for it, and can't record its result until it has a day. It opens the standings and the tournament's scorers. Each match that was played opens its goals and cards: for the league's responsible user always, and for anyone else once something was noted (`has_stats`). The league's responsible user can create them all with one tap (`POST /tournaments/{id}/fixtures`), edit each one, record its result, and delete them all while none has a result, after confirming (`DELETE /tournaments/{id}/fixtures`), with or without signal. Only the API can draw them, so without signal they appear once it returns. Before creating them it says what is missing: the start date and format, two teams, or in a tournament with groups two teams for each ("Cada grupo necesita al menos dos equipos. Antes mueve un equipo al Grupo B."). Once every match has a result, the responsible user can create the playoffs, choosing how many teams go on, whether each tie is one match or two (with the final as one match or two as well), and whether there is a match for third place (`POST /tournaments/{id}/playoffs`), and delete them while none has a result (`DELETE` on the same address). They are listed first, with the champion once there is one. In a tie of two matches each says whether it is the "Ida" or the "Vuelta", and the second shows the score over both and who won ("Global: 3 – 2. Gana Team Rex.") |
| `/app/leagues/{id}/tournaments/{tournamentId}/fixtures/{fixtureId}/edit` | The league's responsible user | Change a match's day, time and field (`PUT /tournaments/{id}/fixtures/{fixtureId}`), with or without signal. It says that the teams are told when a match is moved. A match without a result can be postponed from here with one tap (`PUT /tournaments/{id}/fixtures/{fixtureId}/postponement`), with or without signal. For a postponed match the screen is "Reprogramar partido": saving its new day puts it back in the calendar, and saving the day it had leaves it as it was going to be played. Anyone else is told that only the responsible user can |
| `/app/leagues/{id}/tournaments/{tournamentId}/fixtures/{fixtureId}/result` | The league's responsible user | Record or correct a match's score, or the team that didn't show up (`PUT /tournaments/{id}/fixtures/{fixtureId}/result`), with the penalties when a playoff tie is level, and take it back, after confirming (`DELETE` on the same address), with or without signal. The second leg of a tie shows how the first one ended, and is level or not by the score over both. A postponed match has no form: it says to reschedule it first. Anyone else is told that only the responsible user can |
| `/app/leagues/{id}/tournaments/{tournamentId}/fixtures/{fixtureId}/stats` | Signed in | A match's goals and cards, team by team (`GET /tournaments/{id}/fixtures/{fixtureId}/stats`). The league's responsible user gets both rosters and notes each player's goals and card, as many or as few as they want, with or without signal (`PUT` on the same address); a team's players can't add up to more than it scored. Anyone else reads what was noted ("2 goles · amarilla"). In soccer, a player who had to miss the match for their cards is marked "Suspendido para este partido", and can be noted all the same. In American football it is "Puntos por jugador", without cards or suspended players |
| `/app/leagues/{id}/tournaments/{tournamentId}/stats` | Signed in | The tournament's scorers, and in soccer its cards, each player with their team (`GET /tournaments/{id}/stats`). In soccer it also lists under "Suspendidos" who misses their team's next match, with how many matches and why, and says what suspends a player in the tournament; American football has neither. Only the API works them out, so it says when changes are still waiting to be sent (in soccer, results too: they say which matches were missed), and refreshes once they are |
| `/app/leagues/{id}/tournaments/{tournamentId}/standings` | Signed in | The tournament's table, or one for each group under its name, with how the playoffs take teams from them (`GET /tournaments/{id}/standings`). Only the API works it out, so it says when results are still waiting to be sent, and refreshes once they are. The column for what a team scored less what it let in (`score_difference`) is headed "DG" in soccer and "AVG", the average, in American football |
| `/app/leagues/{id}/tournaments/{tournamentId}/edit` | The league's responsible user | Change a tournament (`PUT /tournaments/{id}`) or delete it, after confirming (`DELETE /tournaments/{id}`), with or without signal. Its sport can't change while it has teams, nor its start date, format and groups while it has fixtures; a soccer tournament's "Amarillas para suspender" can change at any time. Its branch can only be one that the teams already in it are of; with teams of several branches there is none to choose until some are removed. A tournament made before there were branches is asked for one when it is edited. Anyone else is told that only the responsible user can |

The screens of a tournament word things as its [sport](#sports) does: goals or points, "liguilla" or "postemporada", and penalties and cards only in soccer. Flag football reads as American football does. Teams and tournaments show their sport wherever they are listed, and their [branch](#branches) once they have one ("Rama varonil").

Which matches are still to come, and until when a moved one is told of, goes by [the day at the field](#today-at-the-field): the one on the clock of the match's league, wherever the phone is. So a team's next match, the notices in "Avisos", a tournament's matches and its public page say the same to someone in Tijuana and to someone in Cancún. A copy saved before the API sent a league's time zone goes by the centre's.

A visitor who opens a signed-in screen from a link, such as `/app/leagues/3`, is asked to sign in and then taken there. Signed-in users who open a visitor screen go home. A tournament's public link opens for both.

### How it handles a bad connection

- **App shell:** a service worker stores the app's files on first visit, so it opens without signal. A new version is offered with an "Actualizar" prompt instead of replacing the running one.
- **Reading:** data is saved in IndexedDB and shown immediately, then refreshed in the background. When the refresh fails, the saved copy stays on screen with the time it was saved. When the API accepts a change while a refresh is on its way, the app asks again, so an answer from before the change never undoes it on screen.
- **Writing:** changes go to a queue (the outbox) in IndexedDB first and are sent in the order they were made. A change that fails for lack of signal, or because the server had a temporary problem, is retried after 2, 5, 15, 30 and then every 60 seconds, as well as when the signal returns and when the app is reopened. When the API sends `Retry-After`, the app waits at least that long, up to 5 minutes. A change the API rejects (for example, a validation error) is set aside for the user to retry or discard. Each change carries an `Idempotency-Key` header that stays the same across retries, so the API never applies a change twice when a response was lost ([details](#retrying-writes-safely-idempotency-key)). If a retry arrives while the API is still processing an earlier attempt, the API answers `409` with `Retry-After`, and the app waits and tries again.
- **Connectivity:** `navigator.onLine` is unreliable on weak signal, so the app decides from how its requests actually go, and while it thinks it is offline it checks `/up` every 15 seconds.
- **Timeouts:** reads give up after 10 seconds and writes after 20, instead of hanging on a dead connection.
- **Sessions:** the session survives restarts and works offline. Signing out works offline too; revoking the token waits in the queue. If the API rejects the token, queued changes are kept and sent once the same account signs in again, also under an email it changed on another device: the app then asks the API who signed in (`GET /user`). Signing in with a different account discards them, along with the data saved on the device.
- **Size:** the first download is kept under 100 KB gzip (CI enforces it), and the app uses system fonts.

Signing in, creating an account and recovering a password need a connection.

### Deployment

The build must run on deploy (`cd pwa && npm ci && npm run build`), since `public/app` is not committed.

For the emails that recover passwords, set `APP_NAME=Montana`, `APP_URL` to the public `https://` address (their links are built from it), `MAIL_MAILER` and its credentials, and `MAIL_FROM_ADDRESS` to an address the mail service lets you send from.

For the web server:

- Serve over HTTPS: browsers only run service workers on secure origins (and `localhost`).
- Redirect HTTP to HTTPS. A team's [calendar](#a-teams-calendar) is added through a `webcal://` link, which doesn't say which of the two to use, and some calendars try HTTP first.
- Send `Cache-Control: no-cache` for `/app/`, `/app/index.html` and `/app/sw.js`, so new versions are picked up. Laravel sends it for deep links such as `/app/register`, but the web server answers `/app/` and the other files itself.
- Files in `/app/assets/` have hashed names and can be cached for a year (`Cache-Control: public, max-age=31536000, immutable`).
- Enable gzip or Brotli for `.js`, `.css`, `.html` and `.svg`.
- Send `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` with the files the web server answers itself, such as `/app/`. Laravel adds them only to what it answers (see [Security headers](#security-headers)). The web app's own policy is inside `index.html`, so it needs nothing here.
- If a proxy or load balancer handles HTTPS in front of Laravel, list it as a trusted proxy (`$middleware->trustProxies(...)` in `bootstrap/app.php`). Otherwise Laravel sees plain HTTP and leaves out `Strict-Transport-Security`, and it takes the proxy's address for everyone's, so all callers without a session share one allowance of the [request limits](#request-limits) and of sign-in attempts per email.

## Continuous integration

`.github/workflows/ci.yml` runs once for every commit pushed to a pull request targeting `master` or `develop`. It can also be started by hand from the Actions tab. It does not run again on the push that a merge makes, because the pull request already ran the same checks.

These four checks are required to merge into `master` and `develop`:

- **Unit tests**, which passes only if the suite passes on PHP 8.3, 8.4 and 8.5 (each version also reports its own `Unit tests (PHP x.y)` check)
- **Coverage (minimum 80%)**, which fails the build if line coverage drops below 80%
- **Migrations (MySQL)**, which runs migrations and seeders on MySQL 8
- **PWA**, which lints, checks formatting, type-checks, tests (minimum 80% coverage), builds and size-checks the web app on Node 26

## Branching model

This project uses Git Flow:

- `master`: production releases
- `develop`: integration branch for the next release
- `feature/*`: branched from `develop`, merged back through a pull request
- `release/*` and `hotfix/*`: as defined by Git Flow

Each pull request targets `develop` (or `master` for hotfixes) directly and stands on its own: pull requests are never stacked on one another or made dependent on another open pull request. A pull request may contain several commits.
