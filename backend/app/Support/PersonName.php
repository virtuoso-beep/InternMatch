<?php

namespace App\Support;

/**
 * A person's name in title case: "rhea palomo omega" -> "Rhea Palomo Omega", "MARIA SANTOS" -> "Maria Santos".
 * Each word (also after a hyphen or apostrophe: "Ana-Marie", "O'Brien") starts with a capital. Words already in
 * mixed case are kept ("McDonald"), initials stay ("R."), and Roman numerals stay upper case ("III").
 * Only for names of people: never for e-mail addresses, usernames, passwords or codes.
 */
class PersonName
{
    public static function format(?string $name): ?string
    {
        if ($name === null) {
            return null;
        }
        $name = preg_replace('/\s+/u', ' ', trim($name));

        return preg_replace_callback('/[\p{L}\p{M}]+/u', function (array $m): string {
            $word = $m[0];
            if (preg_match('/^(I|II|III|IV|V|VI|VII|VIII|IX|X)$/u', $word)) {
                return $word;
            }
            $lower = mb_strtolower($word);
            $upper = mb_strtoupper($word);
            // All in one case (typed in lower or in capitals): first letter capital, the rest small.
            if ($word === $lower || ($word === $upper && mb_strlen($word) > 1)) {
                return mb_strtoupper(mb_substr($lower, 0, 1)).mb_substr($lower, 1);
            }

            // Mixed case as typed (McDonald, DeGuzman): only make sure it starts with a capital.
            return mb_strtoupper(mb_substr($word, 0, 1)).mb_substr($word, 1);
        }, $name);
    }
}
