<?php

use App\Http\Controllers\Api\V1\Leagues\LeaguesController;
use App\Http\Controllers\Api\V1\Teams\TeamCalendarController;
use App\Http\Controllers\Api\V1\Teams\TeamFixtureController;
use App\Http\Controllers\Api\V1\Teams\TeamInvitationController;
use App\Http\Controllers\Api\V1\Teams\TeamMemberController;
use App\Http\Controllers\Api\V1\Teams\TeamsController;
use App\Http\Controllers\Api\V1\Teams\TeamSuspensionController;
use App\Http\Controllers\Api\V1\Tournaments\FixtureController;
use App\Http\Controllers\Api\V1\Tournaments\PlayerStatsController;
use App\Http\Controllers\Api\V1\Tournaments\PlayoffController;
use App\Http\Controllers\Api\V1\Tournaments\PublicLinkController;
use App\Http\Controllers\Api\V1\Tournaments\ResultController;
use App\Http\Controllers\Api\V1\Tournaments\StandingsController;
use App\Http\Controllers\Api\V1\Tournaments\TournamentController;
use App\Http\Controllers\Api\V1\Tournaments\TournamentGroupController;
use App\Http\Controllers\Api\V1\Tournaments\TournamentTeamController;
use App\Http\Controllers\Api\V1\Users\AccountController;
use App\Http\Controllers\Api\V1\Users\PasswordController;
use App\Http\Controllers\Api\V1\Users\UserController;
use App\Models\Team;
use App\Models\Tournament;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API v1 Routes
|--------------------------------------------------------------------------
|
| Loaded by routes/api.php under the /api/v1 prefix.
|
*/

Route::post('login', [UserController::class, 'login'])
    ->middleware('throttle:login')
    ->name('login');
Route::post('register', [UserController::class, 'register'])->name('register');
Route::post('password/forgot', [PasswordController::class, 'forgotPassword'])
    ->middleware('throttle:password-forgot')
    ->name('password.forgot');
Route::post('password/reset', [PasswordController::class, 'resetPassword'])->name('password.reset');
Route::get('unauthorized', [UserController::class, 'unauthorized'])->name('unauthorized');

// A tournament its league shared, for anyone who has its link: no account
// is needed, and the token in the address is all that opens it.
Route::get('public/tournaments/{token}', [PublicLinkController::class, 'showTournament'])
    ->where('token', '[a-z0-9]{'.Tournament::PUBLIC_TOKEN_LENGTH.'}')
    ->name('public.tournaments.show');

// A team's matches as a calendar, for the calendars of whoever has its
// address: they can't sign in, and the token in it is all that opens it.
Route::get('public/teams/{token}/calendar.ics', [TeamCalendarController::class, 'showCalendar'])
    ->where('token', '[a-z0-9]{'.Team::CALENDAR_TOKEN_LENGTH.'}')
    ->name('public.teams.calendar.show');

// Writes here can carry an Idempotency-Key header to be safely retried
// (see App\Http\Middleware\HandleIdempotencyKey).
Route::middleware(['auth:sanctum', 'idempotent'])->group(function () {
    Route::post('logout', [UserController::class, 'logout'])->name('logout');
    Route::get('user', [UserController::class, 'currentUser'])->name('user.show');
    // They ask for the password the user has, and share a limit of tries.
    Route::put('user', [AccountController::class, 'updateDetails'])
        ->middleware('throttle:password-check')
        ->name('user.update');
    Route::put('user/password', [AccountController::class, 'updatePassword'])
        ->middleware('throttle:password-check')
        ->name('user.password.update');
    Route::delete('user', [AccountController::class, 'deleteAccount'])
        ->middleware('throttle:password-check')
        ->name('user.destroy');
    Route::get('user/profile', [UserController::class, 'profile'])->name('profile.show');
    Route::post('user/profile', [UserController::class, 'createProfile'])->name('profile.store');
    // A POST, so the email travels in the body and stays out of URLs and logs.
    Route::post('users/lookup', [UserController::class, 'lookupUser'])
        ->middleware('throttle:user-lookup')
        ->name('users.lookup');

    Route::post('teams', [TeamsController::class, 'createTeam'])->name('teams.store');
    Route::get('teams', [TeamsController::class, 'getTeamsByUser'])->name('teams.index');
    Route::get('user/teams', [TeamsController::class, 'getTeamsPlayedByUser'])->name('user.teams.index');
    Route::get('user/moved-fixtures', [TeamFixtureController::class, 'getMovedFixtures'])->name('user.moved-fixtures.index');
    Route::get('user/suspensions', [TeamSuspensionController::class, 'getUserSuspensions'])->name('user.suspensions.index');
    Route::get('teams/{id}', [TeamsController::class, 'getTeamById'])->whereNumber('id')->name('teams.show');
    Route::put('teams/{id}', [TeamsController::class, 'updateTeam'])->whereNumber('id')->name('teams.update');
    Route::delete('teams/{id}', [TeamsController::class, 'deleteTeam'])->whereNumber('id')->name('teams.destroy');
    Route::put('teams/{id}/captain', [TeamsController::class, 'updateCaptain'])->whereNumber('id')->name('teams.captain.update');

    // A POST for the same reason as users/lookup, and they share a limit:
    // both tell whether an email has an account.
    Route::post('teams/lookup', [TeamsController::class, 'lookupTeams'])
        ->middleware('throttle:user-lookup')
        ->name('teams.lookup');

    Route::get('teams/{id}/members', [TeamMemberController::class, 'getTeamMembers'])->whereNumber('id')->name('teams.members.index');
    Route::post('teams/members/drop', [TeamMemberController::class, 'dropUserFromTeam'])->name('teams.members.drop');

    // Players join a team by accepting its captain's invitation. One is
    // known by its team and its player: there is one at most for the two.
    Route::get('teams/{id}/invitations', [TeamInvitationController::class, 'getTeamInvitations'])->whereNumber('id')->name('teams.invitations.index');
    Route::post('teams/{id}/invitations', [TeamInvitationController::class, 'invite'])
        ->whereNumber('id')
        ->middleware('throttle:team-invitations')
        ->name('teams.invitations.store');
    Route::delete('teams/{id}/invitations/{userId}', [TeamInvitationController::class, 'cancel'])
        ->whereNumber(['id', 'userId'])
        ->name('teams.invitations.destroy');
    Route::get('user/invitations', [TeamInvitationController::class, 'getUserInvitations'])->name('user.invitations.index');
    Route::put('user/invitations/{teamId}', [TeamInvitationController::class, 'accept'])->whereNumber('teamId')->name('user.invitations.accept');
    Route::delete('user/invitations/{teamId}', [TeamInvitationController::class, 'decline'])->whereNumber('teamId')->name('user.invitations.decline');

    Route::get('teams/{id}/fixtures', [TeamFixtureController::class, 'getFixtures'])->whereNumber('id')->name('teams.fixtures.index');
    Route::put('teams/{id}/calendar', [TeamCalendarController::class, 'createLink'])->whereNumber('id')->name('teams.calendar.update');
    Route::delete('teams/{id}/calendar', [TeamCalendarController::class, 'deleteLink'])->whereNumber('id')->name('teams.calendar.destroy');
    Route::get('teams/{id}/suspensions', [TeamSuspensionController::class, 'getSuspensions'])->whereNumber('id')->name('teams.suspensions.index');

    Route::get('leagues', [LeaguesController::class, 'getAllLeagues'])->name('leagues.index');
    Route::post('leagues', [LeaguesController::class, 'createLeague'])->name('leagues.store');
    Route::put('leagues/{id}', [LeaguesController::class, 'updateLeague'])->whereNumber('id')->name('leagues.update');
    Route::delete('leagues/{id}', [LeaguesController::class, 'deleteLeague'])->whereNumber('id')->name('leagues.destroy');

    Route::get('leagues/{leagueId}/tournaments', [TournamentController::class, 'getTournamentsByLeague'])
        ->whereNumber('leagueId')
        ->name('leagues.tournaments.index');
    Route::post('leagues/{leagueId}/tournaments', [TournamentController::class, 'createTournament'])
        ->whereNumber('leagueId')
        ->name('leagues.tournaments.store');
    Route::put('tournaments/{id}', [TournamentController::class, 'updateTournament'])->whereNumber('id')->name('tournaments.update');
    Route::delete('tournaments/{id}', [TournamentController::class, 'deleteTournament'])->whereNumber('id')->name('tournaments.destroy');

    Route::put('tournaments/{id}/public-link', [PublicLinkController::class, 'createLink'])->whereNumber('id')->name('tournaments.public-link.update');
    Route::delete('tournaments/{id}/public-link', [PublicLinkController::class, 'deleteLink'])->whereNumber('id')->name('tournaments.public-link.destroy');
    Route::put('tournaments/{id}/public-suspensions', [PublicLinkController::class, 'showSuspended'])->whereNumber('id')->name('tournaments.public-suspensions.update');
    Route::delete('tournaments/{id}/public-suspensions', [PublicLinkController::class, 'hideSuspended'])->whereNumber('id')->name('tournaments.public-suspensions.destroy');

    Route::get('tournaments/{id}/teams', [TournamentTeamController::class, 'getTeams'])->whereNumber('id')->name('tournaments.teams.index');
    Route::post('tournaments/{id}/teams', [TournamentTeamController::class, 'addTeam'])->whereNumber('id')->name('tournaments.teams.store');
    Route::delete('tournaments/{id}/teams/{teamId}', [TournamentTeamController::class, 'removeTeam'])
        ->whereNumber(['id', 'teamId'])
        ->name('tournaments.teams.destroy');

    // The groups of a tournament that has more than one: the draw, and a
    // team's move to another.
    Route::put('tournaments/{id}/groups', [TournamentGroupController::class, 'drawGroups'])->whereNumber('id')->name('tournaments.groups.update');
    Route::put('tournaments/{id}/teams/{teamId}/group', [TournamentGroupController::class, 'updateTeamGroup'])
        ->whereNumber(['id', 'teamId'])
        ->name('tournaments.teams.group.update');

    Route::get('tournaments/{id}/fixtures', [FixtureController::class, 'getFixtures'])->whereNumber('id')->name('tournaments.fixtures.index');
    Route::post('tournaments/{id}/fixtures', [FixtureController::class, 'generateFixtures'])->whereNumber('id')->name('tournaments.fixtures.store');
    Route::delete('tournaments/{id}/fixtures', [FixtureController::class, 'deleteFixtures'])->whereNumber('id')->name('tournaments.fixtures.destroy');
    Route::put('tournaments/{id}/fixtures/{fixtureId}', [FixtureController::class, 'updateFixture'])
        ->whereNumber(['id', 'fixtureId'])
        ->name('tournaments.fixtures.update');
    Route::put('tournaments/{id}/fixtures/{fixtureId}/postponement', [FixtureController::class, 'postponeFixture'])
        ->whereNumber(['id', 'fixtureId'])
        ->name('tournaments.fixtures.postponement.update');
    Route::put('tournaments/{id}/fixtures/{fixtureId}/result', [ResultController::class, 'recordResult'])
        ->whereNumber(['id', 'fixtureId'])
        ->name('tournaments.fixtures.result.update');
    Route::delete('tournaments/{id}/fixtures/{fixtureId}/result', [ResultController::class, 'clearResult'])
        ->whereNumber(['id', 'fixtureId'])
        ->name('tournaments.fixtures.result.destroy');

    Route::post('tournaments/{id}/playoffs', [PlayoffController::class, 'createPlayoffs'])->whereNumber('id')->name('tournaments.playoffs.store');
    Route::delete('tournaments/{id}/playoffs', [PlayoffController::class, 'deletePlayoffs'])->whereNumber('id')->name('tournaments.playoffs.destroy');

    Route::get('tournaments/{id}/standings', [StandingsController::class, 'getStandings'])->whereNumber('id')->name('tournaments.standings.show');

    Route::get('tournaments/{id}/stats', [PlayerStatsController::class, 'getTournamentStats'])->whereNumber('id')->name('tournaments.stats.show');
    Route::get('tournaments/{id}/fixtures/{fixtureId}/stats', [PlayerStatsController::class, 'getMatchStats'])
        ->whereNumber(['id', 'fixtureId'])
        ->name('tournaments.fixtures.stats.show');
    Route::put('tournaments/{id}/fixtures/{fixtureId}/stats', [PlayerStatsController::class, 'saveMatchStats'])
        ->whereNumber(['id', 'fixtureId'])
        ->name('tournaments.fixtures.stats.update');
});
