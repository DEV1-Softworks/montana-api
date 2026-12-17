<?php

namespace App\Enums;

/**
 * How a tournament is played, as the API stores and sends it.
 */
enum TournamentFormat: int
{
    /** Every team plays every other team once. */
    case SingleRoundRobin = 1;

    /** Every team plays every other team twice, home and away. */
    case DoubleRoundRobin = 2;
}
