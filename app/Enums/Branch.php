<?php

namespace App\Enums;

/**
 * The branch a team plays in and a tournament is of, as the API stores and
 * sends it: who its players are. Which ones a sport has is up to the sport
 * (see Sport::branches).
 */
enum Branch: int
{
    case Male = 1;

    case Female = 2;

    /** Men and women on one team. */
    case Mixed = 3;

    /** Its name after "rama", in a sentence. */
    public function label(): string
    {
        return match ($this) {
            self::Male => 'varonil',
            self::Female => 'femenil',
            self::Mixed => 'mixta',
        };
    }
}
