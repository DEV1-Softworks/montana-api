<?php

namespace Tests\Unit\Models;

use App\Models\User;
use Laravel\Sanctum\HasApiTokens;
use Tests\TestCase;

class UserTest extends TestCase
{
    public function test_uses_sanctum_api_tokens(): void
    {
        $this->assertContains(HasApiTokens::class, class_uses_recursive(User::class));
    }

    public function test_sensitive_attributes_are_hidden_from_serialization(): void
    {
        $user = new User;
        $user->forceFill([
            'name' => 'Juan',
            'email' => 'juan@example.com',
            'password' => 'hashed-value',
            'remember_token' => 'token',
        ]);

        $array = $user->toArray();

        $this->assertArrayNotHasKey('password', $array);
        $this->assertArrayNotHasKey('remember_token', $array);
        $this->assertSame('juan@example.com', $array['email']);
    }

    public function test_password_is_cast_as_hashed(): void
    {
        $this->assertSame('hashed', (new User)->getCasts()['password']);
    }
}
