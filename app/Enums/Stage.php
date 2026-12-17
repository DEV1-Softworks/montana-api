<?php

namespace App\Enums;

/**
 * The part of a tournament a match belongs to, as the API stores and sends
 * it. The ones after Regular are the playoffs, in the order they are played.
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
     * The stage that playoffs between this many teams start at, or null
     * when there is none.
     */
    public static function startingWith(int $teams): ?self
    {
        foreach (self::cases() as $stage) {
            if ($stage->teams() === $teams) {
                return $stage;
            }
        }

        return null;
    }

    /** How many teams play it, or null when that isn't set. */
    public function teams(): ?int
    {
        return match ($this) {
            self::Regular => null,
            self::RoundOf16 => 16,
            self::Quarterfinals => 8,
            self::Semifinals => 4,
            self::Final => 2,
        };
    }

    /** The stage its winners go to; null when there is nothing left to win. */
    public function next(): ?self
    {
        return match ($this) {
            self::Regular, self::Final => null,
            default => self::from($this->value + 1),
        };
    }
}
