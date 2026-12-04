<?php

namespace App\Rules;

use App\Support\PhoneNumber;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * A Philippine phone number, already tidied by PhoneNumber::normalize. `mobile` accepts only 09XXXXXXXXX
 * (people's own numbers); `any` also accepts a landline with its area code (company numbers).
 */
class PhilippinePhone implements ValidationRule
{
    public function __construct(private readonly string $kind = 'mobile') {}

    public static function mobile(): self
    {
        return new self('mobile');
    }

    public static function any(): self
    {
        return new self('any');
    }

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if ($value === null || $value === '') {
            return;
        }
        $number = is_string($value) ? $value : '';
        $valid = $this->kind === 'mobile'
            ? PhoneNumber::isMobile($number)
            : PhoneNumber::isMobile($number) || PhoneNumber::isLandline($number);
        if (! $valid) {
            $fail($this->kind === 'mobile' ? PhoneNumber::MOBILE_MESSAGE : PhoneNumber::PHONE_MESSAGE);
        }
    }
}
