<?php

namespace App\Filament\Pages\Auth;

use Filament\Auth\Pages\Login as BaseLogin;
use SensitiveParameter;

/**
 * Management panel sign-in. The panel is for the real administrators: test data and real data are separate worlds,
 * so only real accounts are looked up (a test account with the same e-mail is never signed in here).
 */
class Login extends BaseLogin
{
    protected function getCredentialsFromFormData(#[SensitiveParameter] array $data): array
    {
        return parent::getCredentialsFromFormData($data) + ['is_synthetic' => false];
    }
}
