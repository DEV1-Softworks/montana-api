<?php

use App\Http\Controllers\Api\V1\Leagues\LeaguesController;
use App\Http\Controllers\Api\V1\Teams\TeamMemberController;
use App\Http\Controllers\Api\V1\Teams\TeamsController;
use App\Http\Controllers\Api\V1\Users\UserController;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| API v1 Routes
|--------------------------------------------------------------------------
|
| Loaded by routes/api.php under the /api/v1 prefix.
|
*/

Route::post('login', [UserController::class, 'login'])->name('login');
Route::post('register', [UserController::class, 'register'])->name('register');
Route::get('unauthorized', [UserController::class, 'unauthorized'])->name('unauthorized');

Route::middleware('auth:sanctum')->group(function () {
    Route::post('logout', [UserController::class, 'logout'])->name('logout');
    Route::get('user/profile', [UserController::class, 'profile'])->name('profile.show');
    Route::post('user/profile', [UserController::class, 'createProfile'])->name('profile.store');

    Route::post('teams', [TeamsController::class, 'createTeam'])->name('teams.store');
    Route::get('teams', [TeamsController::class, 'getTeamsByUser'])->name('teams.index');
    Route::get('teams/{id}', [TeamsController::class, 'getTeamById'])->name('teams.show');
    Route::put('teams/{id}', [TeamsController::class, 'updateTeam'])->name('teams.update');
    Route::delete('teams/{id}', [TeamsController::class, 'deleteTeam'])->name('teams.destroy');

    Route::get('teams/{id}/members', [TeamMemberController::class, 'getTeamMembers'])->name('teams.members.index');
    Route::post('teams/members/add', [TeamMemberController::class, 'addUserToTeam'])->name('teams.members.add');
    Route::post('teams/members/drop', [TeamMemberController::class, 'dropUserFromTeam'])->name('teams.members.drop');

    Route::get('leagues', [LeaguesController::class, 'getAllLeagues'])->name('leagues.index');
    Route::post('leagues', [LeaguesController::class, 'createLeague'])->name('leagues.store');
    Route::put('leagues', [LeaguesController::class, 'updateLeague'])->name('leagues.update');
    Route::delete('leagues', [LeaguesController::class, 'deleteLeague'])->name('leagues.destroy');
});
