<?php

namespace App\Enums;

/**
 * The part of a tournament a match belongs to, as the API stores and sends
 * it. The ones after Regular are the playoffs.
 */
enum Stage: int
{
    /** The rounds where every team plays every other. */
    case Regular = 1;

    case RoundOf16 = 2;

    case Quarterfinals = 3;

    case Semifinals = 4;

    case Final = 5;

    /**
     * Between the two teams that lost the semifinals, when the tournament
     * has it. It has the last number because it came last: it is played
     * before the final.
     */
    case ThirdPlace = 6;

    /**
     * The stage that playoffs between this many teams start at, or null
     * when there is none.
     */
    public static function startingWith(int $teams): ?self
    {
        foreach (self::cases() as $stage) {
            if (self::ThirdPlace !== $stage && $stage->teams() === $teams) {
                return $stage;
            }
        }

        return null;
    }

    /**
     * What a match of this stage is called: "Jornada 3" in the regular
     * rounds, by its round, and the stage's name in the playoffs.
     */
    public function matchName(int $round): string
    {
        return match ($this) {
            self::Regular => 'Jornada '.$round,
            self::RoundOf16 => 'Octavos de final',
            self::Quarterfinals => 'Cuartos de final',
            self::Semifinals => 'Semifinales',
            self::Final => 'Final',
            self::ThirdPlace => 'Tercer lugar',
        };
    }

    /** How many teams play it, or null when that isn't set. */
    public function teams(): ?int
    {
        return match ($this) {
            self::Regular => null,
            self::RoundOf16 => 16,
            self::Quarterfinals => 8,
            self::Semifinals => 4,
            self::Final, self::ThirdPlace => 2,
        };
    }

    /** The stage its winners go to; null when there is nothing left to win. */
    public function next(): ?self
    {
        return match ($this) {
            self::Regular, self::Final, self::ThirdPlace => null,
            default => self::from($this->value + 1),
        };
    }
}
