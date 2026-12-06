<?php

namespace App\Enums;

/**
 * A profile's gender, as the API stores and sends it.
 */
enum Gender: int
{
    case Male = 1;
    case Female = 2;
}
