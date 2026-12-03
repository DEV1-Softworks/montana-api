<?php

use App\Http\Controllers\Api\Leagues\LeaguesController;
use App\Http\Controllers\Api\Teams\TeamMemberController;
use App\Http\Controllers\Api\Teams\TeamsController;
use App\Http\Controllers\Api\Users\UserController;
use Illuminate\Support\Facades\Route;

Route::post('login', [UserController::class, 'login']);
Route::post('register', [UserController::class, 'register']);
Route::get('/unauthorized', [UserController::class, 'unauthorized']);

Route::middleware('auth:sanctum')->group(function () {
    Route::post('logout', [UserController::class, 'logout']);
    Route::get('/user/profile', [UserController::class, 'profile']);
    Route::post('/user/profile', [UserController::class, 'createProfile']);

    Route::post('/teams', [TeamsController::class, 'createTeam']);
    Route::get('/teams', [TeamsController::class, 'getTeamsByUser']);
    Route::get('/teams/{id}', [TeamsController::class, 'getTeamById']);
    Route::put('/teams/{id}', [TeamsController::class, 'updateTeam']);
    Route::delete('/teams/{id}', [TeamsController::class, 'deleteTeam']);

    Route::get('/teams/{id}/members', [TeamMemberController::class, 'getTeamMembers']);
    Route::post('/teams/members/add', [TeamMemberController::class, 'addUserToTeam']);
    Route::post('/teams/members/drop', [TeamMemberController::class, 'dropUserFromTeam']);

    Route::get('/leagues', [LeaguesController::class, 'getAllLeagues']);
    Route::post('/leagues', [LeaguesController::class, 'createLeague']);
    Route::put('/leagues', [LeaguesController::class, 'updateLeague']);
    Route::delete('/leagues', [LeaguesController::class, 'deleteLeague']);
});
