<?php

namespace Tests\Unit\Lang;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * resources/lang/es/validation.php must cover every rule Laravel has: a
 * missing one falls back to English, in front of people using the app.
 */
class SpanishValidationTest extends TestCase
{
    /**
     * @return array<string, mixed>
     */
    private static function lines(string $file): array
    {
        return require dirname(__DIR__, 3).'/'.$file;
    }

    /**
     * @return array<string, mixed>
     */
    private static function english(): array
    {
        return self::lines('vendor/laravel/framework/src/Illuminate/Translation/lang/en/validation.php');
    }

    /**
     * @return array<string, mixed>
     */
    private static function spanish(): array
    {
        return self::lines('resources/lang/es/validation.php');
    }

    /**
     * Every message, keyed "rule" or "rule.type", without the custom
     * messages and field names (which Laravel's file only has examples of).
     *
     * @param  array<string, mixed>  $lines
     * @return array<string, string>
     */
    private static function messages(array $lines): array
    {
        $messages = [];

        foreach ($lines as $rule => $line) {
            if (in_array($rule, ['custom', 'attributes'], true)) {
                continue;
            }

            if (is_array($line)) {
                foreach ($line as $type => $message) {
                    $messages["{$rule}.{$type}"] = $message;
                }
            } else {
                $messages[$rule] = $line;
            }
        }

        return $messages;
    }

    public function test_every_rule_has_a_spanish_message(): void
    {
        $this->assertSame([], array_keys(array_diff_key(self::messages(self::english()), self::messages(self::spanish()))));
    }

    public function test_there_are_no_messages_for_rules_laravel_does_not_have(): void
    {
        $this->assertSame([], array_keys(array_diff_key(self::messages(self::spanish()), self::messages(self::english()))));
    }

    /**
     * @return array<string, array{0: string, 1: string}>
     */
    public static function translations(): array
    {
        $english = self::messages(self::english());
        $cases = [];

        foreach (self::messages(self::spanish()) as $rule => $spanish) {
            $cases[$rule] = [$english[$rule] ?? '', $spanish];
        }

        return $cases;
    }

    /**
     * Placeholders are filled in by name: a translation that drops or
     * misspells one leaves a gap or a raw ":min" in the message.
     */
    #[DataProvider('translations')]
    public function test_messages_keep_their_placeholders(string $english, string $spanish): void
    {
        $placeholders = function (string $message): array {
            preg_match_all('/:[a-z_]+/', $message, $matches);
            $found = array_unique($matches[0]);
            sort($found);

            return $found;
        };

        $this->assertSame($placeholders($english), $placeholders($spanish));
    }
}
