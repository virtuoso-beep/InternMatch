<?php

namespace App\Support;

/**
 * Philippine phone numbers, one rule for the whole system (the frontend mirrors it in lib/phone.ts).
 *
 * - Only formatting is tidied: spaces, dashes, dots and brackets are dropped, and the country code
 *   (+63 or 63) is written as the leading 0. Digits are never added, removed or changed.
 * - A mobile number is 09 followed by 9 digits (11 digits).
 * - A landline is 0 + area code + number, 10 digits: 02 8XXX XXXX for Metro Manila, 0XX XXX XXXX elsewhere.
 * - Numbers are stored as text, so the leading 0 is always kept.
 */
final class PhoneNumber
{
    public const MOBILE_MESSAGE = 'Enter a Philippine mobile number: 11 digits starting with 09, for example 0917 123 4567 (or +63 917 123 4567).';

    public const PHONE_MESSAGE = 'Enter a Philippine mobile number (0917 123 4567) or a landline with its area code (084 655 1234).';

    /**
     * The number with formatting removed and +63 written as 0, or the input unchanged (trimmed) when it
     * contains anything other than digits and formatting, so validation reports it instead of hiding it.
     */
    public static function normalize(mixed $value): ?string
    {
        if ($value === null) {
            return null;
        }
        if (! is_string($value) && ! is_int($value)) {
            return null;
        }
        $text = trim((string) $value);
        if ($text === '') {
            return null;
        }
        $compact = preg_replace('/[\s\-().]/', '', $text) ?? $text;
        if (! preg_match('/^\+?\d+$/', $compact)) {
            return $text;
        }
        if (preg_match('/^\+?63(\d{9,10})$/', $compact, $match)) {
            return '0'.$match[1];
        }

        return $compact;
    }

    public static function isMobile(?string $number): bool
    {
        return $number !== null && preg_match('/^09\d{9}$/', $number) === 1;
    }

    public static function isLandline(?string $number): bool
    {
        return $number !== null && preg_match('/^0[2-8]\d{8}$/', $number) === 1;
    }

    /** Grouped for reading: 0917 123 4567, 02 8123 4567, 084 655 1234. */
    public static function display(?string $number): ?string
    {
        if ($number === null) {
            return null;
        }
        if (self::isMobile($number)) {
            return substr($number, 0, 4).' '.substr($number, 4, 3).' '.substr($number, 7);
        }
        if (self::isLandline($number)) {
            return str_starts_with($number, '02')
                ? '02 '.substr($number, 2, 4).' '.substr($number, 6)
                : substr($number, 0, 3).' '.substr($number, 3, 3).' '.substr($number, 6);
        }

        return $number;
    }
}
