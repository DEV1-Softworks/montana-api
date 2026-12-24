<?php

namespace Tests\Unit\Enums;

use App\Enums\Branch;
use PHPUnit\Framework\TestCase;

/**
 * The codes are part of the API (the README lists them, and the app keeps
 * the same list): changing one changes the branch of saved teams and
 * tournaments.
 */
class BranchTest extends TestCase
{
    public function test_branches(): void
    {
        $this->assertSame(
            ['Male' => 1, 'Female' => 2, 'Mixed' => 3],
            array_column(Branch::cases(), 'value', 'name')
        );
    }

    /**
     * As messages name them, after "rama".
     */
    public function test_each_branch_has_its_name(): void
    {
        $this->assertSame(['varonil', 'femenil', 'mixta'], array_map(fn (Branch $branch): string => $branch->label(), Branch::cases()));
    }
}
