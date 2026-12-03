<?php

namespace Tests\Unit\Models;

use App\Models\Profile;
use PHPUnit\Framework\TestCase;

class ProfileTest extends TestCase
{
    public function test_user_id_is_not_user_editable(): void
    {
        $this->assertNotContains('user_id', Profile::EDITABLE_FIELDS);
    }

    public function test_fillable_is_user_id_plus_editable_fields(): void
    {
        $this->assertEqualsCanonicalizing(
            ['user_id', ...Profile::EDITABLE_FIELDS],
            (new Profile)->getFillable()
        );
    }

    public function test_country_and_state_are_editable(): void
    {
        $this->assertContains('country', Profile::EDITABLE_FIELDS);
        $this->assertContains('state', Profile::EDITABLE_FIELDS);
    }

    public function test_uses_the_profile_table(): void
    {
        $this->assertSame('profile', (new Profile)->getTable());
    }
}
