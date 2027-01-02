<?php

namespace App\Policies;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\User;

class UserPolicy
{
    public function updateAccess(User $actor, User $user): bool
    {
        // Only an administrator can change an administrator account.
        if ($user->role === Role::Admin && $actor->role !== Role::Admin) {
            return false;
        }

        return $actor->hasPermission(Permission::ManageAccounts)
            && $actor->id !== $user->id;
    }
}
