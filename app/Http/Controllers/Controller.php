<?php

namespace App\Http\Controllers;

abstract class Controller
{
    public int $successStatus = 200;

    public int $badRequestStatus = 400;

    public int $unauthorizedStatus = 401;

    public int $forbiddenStatus = 403;

    public int $notFoundStatus = 404;

    public int $conflictStatus = 409;

    public int $internalServerErrorStatus = 500;
}
