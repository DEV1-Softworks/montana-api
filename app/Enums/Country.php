<?php

namespace App\Enums;

/**
 * A profile's country, by its international calling code. Montana is only
 * offered in Mexico for now.
 */
enum Country: int
{
    case Mexico = 52;
}
