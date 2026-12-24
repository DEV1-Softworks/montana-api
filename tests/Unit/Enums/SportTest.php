<?php

namespace Tests\Unit\Enums;

use App\Enums\Branch;
use App\Enums\Sport;
use PHPUnit\Framework\TestCase;

/**
 * The codes are part of the API (the README lists them, and the app keeps
 * the same list): changing one changes the sport of saved teams and
 * tournaments.
 */
class SportTest extends TestCase
{
    public function test_sports(): void
    {
        $this->assertSame(
            ['Soccer' => 1, 'AmericanFootball' => 2, 'FlagFootball' => 3],
            array_column(Sport::cases(), 'value', 'name')
        );
    }

    /**
     * What the README says of each one.
     */
    public function test_each_sport_has_its_rules(): void
    {
        $rules = fn (Sport $sport): array => [
            $sport->label(),
            $sport->scoreName(),
            $sport->pointsForWin(),
            $sport->pointsForDraw(),
            $sport->noShowScore(),
            $sport->hasPenalties(),
            $sport->playoffsName(),
            $sport->scorersName(),
            $sport->hasCards(),
            $sport->matchMinutes(),
        ];

        $this->assertSame(['fútbol soccer', 'goles', 3, 1, 3, true, 'liguilla', 'goleadores', true, 120], $rules(Sport::Soccer));
        $this->assertSame(['fútbol americano', 'puntos', 2, 1, 1, false, 'postemporada', 'anotadores', false, 180], $rules(Sport::AmericanFootball));
        $this->assertSame(['flag football', 'puntos', 2, 1, 1, false, 'postemporada', 'anotadores', false, 90], $rules(Sport::FlagFootball));
    }

    /**
     * Only flag football is played by men and women on one team.
     */
    public function test_each_sport_has_its_branches(): void
    {
        $this->assertSame([Branch::Male, Branch::Female], Sport::Soccer->branches());
        $this->assertSame([Branch::Male, Branch::Female], Sport::AmericanFootball->branches());
        $this->assertSame([Branch::Male, Branch::Female, Branch::Mixed], Sport::FlagFootball->branches());
    }
}
