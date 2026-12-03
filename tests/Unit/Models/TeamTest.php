<?php

namespace Tests\Unit\Models;

use App\Models\Team;
use App\Models\User;
use PHPUnit\Framework\TestCase;

class TeamTest extends TestCase
{
    private function userWithId(int $id): User
    {
        $user = new User;
        $user->id = $id;

        return $user;
    }

    public function test_is_captained_by_its_captain(): void
    {
        $team = new Team(['captain_user_id' => 7]);

        $this->assertTrue($team->isCaptainedBy($this->userWithId(7)));
    }

    public function test_is_not_captained_by_another_user(): void
    {
        $team = new Team(['captain_user_id' => 7]);

        $this->assertFalse($team->isCaptainedBy($this->userWithId(8)));
    }

    public function test_captain_id_is_compared_as_integer(): void
    {
        // Some database drivers return integer columns as strings.
        $team = new Team(['captain_user_id' => '7']);

        $this->assertTrue($team->isCaptainedBy($this->userWithId(7)));
    }

    public function test_captain_is_mass_assignable(): void
    {
        $this->assertContains('captain_user_id', (new Team)->getFillable());
    }
}
