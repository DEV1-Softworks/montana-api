<?php

namespace Tests\Unit\Enums;

use App\Enums\BloodType;
use App\Enums\Country;
use App\Enums\Gender;
use App\Enums\MexicanState;
use PHPUnit\Framework\TestCase;

/**
 * The codes are part of the API (the README lists them, and the app keeps
 * the same lists): changing one changes what saved profiles mean.
 */
class ProfileCodesTest extends TestCase
{
    public function test_blood_types_run_from_a_positive_to_o_negative(): void
    {
        $this->assertSame(
            ['APositive' => 1, 'ANegative' => 2, 'BPositive' => 3, 'BNegative' => 4,
                'ABPositive' => 5, 'ABNegative' => 6, 'OPositive' => 7, 'ONegative' => 8],
            array_column(BloodType::cases(), 'value', 'name')
        );
    }

    public function test_genders(): void
    {
        $this->assertSame(['Male' => 1, 'Female' => 2], array_column(Gender::cases(), 'value', 'name'));
    }

    public function test_mexico_is_the_only_country_by_its_calling_code(): void
    {
        $this->assertSame(['Mexico' => 52], array_column(Country::cases(), 'value', 'name'));
    }

    public function test_states_are_the_32_inegi_codes(): void
    {
        $this->assertSame(range(1, 32), array_column(MexicanState::cases(), 'value'));
        $this->assertSame(9, MexicanState::CiudadDeMexico->value);
        $this->assertSame(15, MexicanState::EstadoDeMexico->value);
        $this->assertSame(19, MexicanState::NuevoLeon->value);
        $this->assertSame(14, MexicanState::Jalisco->value);
    }
}
