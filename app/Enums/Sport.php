<?php

namespace App\Enums;

/**
 * The sport a team plays and a tournament is of, as the API stores and
 * sends it. What differs between sports is decided here.
 */
enum Sport: int
{
    case Soccer = 1;

    case AmericanFootball = 2;

    /**
     * Without tackling: a play ends when a rival pulls the flag off the
     * belt of whoever has the ball. It is counted as American football is.
     */
    case FlagFootball = 3;

    /**
     * The branches its teams and tournaments can be of. Only flag football
     * is played by men and women on one team.
     *
     * @return list<Branch>
     */
    public function branches(): array
    {
        return match ($this) {
            self::Soccer, self::AmericanFootball => [Branch::Male, Branch::Female],
            self::FlagFootball => [Branch::Male, Branch::Female, Branch::Mixed],
        };
    }

    /** Its name in a sentence. */
    public function label(): string
    {
        return match ($this) {
            self::Soccer => 'fútbol soccer',
            self::AmericanFootball => 'fútbol americano',
            self::FlagFootball => 'flag football',
        };
    }

    /** What a team scores, in a sentence. */
    public function scoreName(): string
    {
        return match ($this) {
            self::Soccer => 'goles',
            self::AmericanFootball, self::FlagFootball => 'puntos',
        };
    }

    /** The players who score, in a sentence. */
    public function scorersName(): string
    {
        return match ($this) {
            self::Soccer => 'goleadores',
            self::AmericanFootball, self::FlagFootball => 'anotadores',
        };
    }

    /** Whether its players are shown yellow and red cards. */
    public function hasCards(): bool
    {
        return self::Soccer === $this;
    }

    /**
     * What a win is worth in the standings. In American and flag football
     * a draw counts as half a win, as their tables are ranked.
     */
    public function pointsForWin(): int
    {
        return match ($this) {
            self::Soccer => 3,
            self::AmericanFootball, self::FlagFootball => 2,
        };
    }

    public function pointsForDraw(): int
    {
        return 1;
    }

    /** What a team wins by when its rival doesn't show up, to none. */
    public function noShowScore(): int
    {
        return match ($this) {
            self::Soccer => 3,
            self::AmericanFootball, self::FlagFootball => 1,
        };
    }

    /**
     * Whether a playoff match that ends in a draw goes to penalties. If
     * not, it is played until someone wins, and the score says who.
     */
    public function hasPenalties(): bool
    {
        return self::Soccer === $this;
    }

    /**
     * How long a match is set aside for in a calendar, in minutes, from
     * kick-off to the last whistle with its breaks. Nobody notes how long
     * each match takes, so it is the usual for the sport.
     */
    public function matchMinutes(): int
    {
        return match ($this) {
            self::Soccer => 120,
            self::AmericanFootball => 180,
            self::FlagFootball => 90,
        };
    }

    /** What its knockout rounds are called, in a sentence. A feminine noun. */
    public function playoffsName(): string
    {
        return match ($this) {
            self::Soccer => 'liguilla',
            self::AmericanFootball, self::FlagFootball => 'postemporada',
        };
    }
}
