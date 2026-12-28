<?php

namespace App\Policies;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\Program;
use App\Models\User;

class ProgramPolicy
{
    public function view(User $user, Program $program): bool
    {
        return ($user->role === Role::Admin && $user->hasPermission(Permission::ManageAcademicRecords))
            || ($user->hasPermission(Permission::ViewProgramRecords)
                && $user->programs()->whereKey($program->id)->exists());
    }

    public function create(User $user): bool
    {
        return $user->hasPermission(Permission::ManageAcademicRecords);
    }

    public function update(User $user, Program $program): bool
    {
        return $user->hasPermission(Permission::ManageAcademicRecords)
            && ($user->role === Role::Admin || $user->programs()->whereKey($program->id)->exists());
    }
}
