# Montana API

REST API for Montana, built with Laravel 13 and authenticated with Laravel Sanctum personal access tokens.

## Requirements

- PHP 8.3 or newer, with the `fileinfo`, `mbstring`, `pdo_mysql` and `pdo_sqlite` extensions
- Composer 2
- MySQL 8 / MariaDB 10, or Docker with Laravel Sail (`docker-compose.yml`)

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
| POST   | `/api/v1/logout`                      | Yes  |
| GET    | `/api/v1/user/profile`                | Yes  |
| POST   | `/api/v1/user/profile`                | Yes  |
| GET    | `/api/v1/teams`                       | Yes  |
| POST   | `/api/v1/teams`                       | Yes  |
| GET    | `/api/v1/teams/{id}`                  | Yes  |
| PUT    | `/api/v1/teams/{id}`                  | Yes  |
| DELETE | `/api/v1/teams/{id}`                  | Yes  |
| GET    | `/api/v1/teams/{id}/members`          | Yes  |
| POST   | `/api/v1/teams/members/add`           | Yes  |
| POST   | `/api/v1/teams/members/drop`          | Yes  |
| GET    | `/api/v1/leagues`                     | Yes  |
| POST   | `/api/v1/leagues`                     | Yes  |
| PUT    | `/api/v1/leagues/{id}`                | Yes  |
| DELETE | `/api/v1/leagues/{id}`                | Yes  |
| GET    | `/api/v1/leagues/{leagueId}/tournaments` | Yes |

Run `php artisan route:list --path=api` for the full list.

## Tests

The suite runs against an in-memory SQLite database (see `phpunit.xml`).

```bash
composer test            # run the suite
composer test:coverage   # run it with coverage; fails below 80% (needs pcov or Xdebug)
```

- `tests/Unit`: unit tests (models and other isolated classes)
- `tests/Feature`: HTTP tests of the API

## Continuous integration

`.github/workflows/ci.yml` runs once for every commit pushed to a pull request targeting `master` or `develop`. It can also be started by hand from the Actions tab. It does not run again on the push that a merge makes, because the pull request already ran the same checks.

These three checks are required to merge into `master` and `develop`:

- **Unit tests**, which passes only if the suite passes on PHP 8.3, 8.4 and 8.5 (each version also reports its own `Unit tests (PHP x.y)` check)
- **Coverage (minimum 80%)**, which fails the build if line coverage drops below 80%
- **Migrations (MySQL)**, which runs migrations and seeders on MySQL 8

## Branching model

This project uses Git Flow:

- `master`: production releases
- `develop`: integration branch for the next release
- `feature/*`: branched from `develop`, merged back through a pull request
- `release/*` and `hotfix/*`: as defined by Git Flow

Each pull request targets `develop` (or `master` for hotfixes) directly and stands on its own: pull requests are never stacked on one another or made dependent on another open pull request. A pull request may contain several commits.
