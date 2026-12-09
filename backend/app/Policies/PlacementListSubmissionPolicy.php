<?php

namespace App\Policies;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\PlacementListSubmission;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Final placement lists. Coordinators: their own program only (all coordinators of a program share its lists).
 * Deans: the programs assigned to them; they approve or return. Admins: view only. Students and supervisors: none.
 */
class PlacementListSubmissionPolicy
{
    public static function programIds(User $user): array
    {
        return DB::table('coordinator_program')->where('user_id', $user->id)->whereNull('removed_at')->pluck('program_id')->map(fn ($id) => (int) $id)->all();
    }

    private function active(User $user): bool
    {
        return $user->status === AccountStatus::Active;
    }

    public function viewAny(User $user): bool
    {
        return $this->active($user) && in_array($user->role, [Role::Coordinator, Role::Dean, Role::Admin], true);
    }

    /** See the lists of one program. */
    public function viewProgram(User $user, int $programId): bool
    {
        if (! $this->active($user)) {
            return false;
        }

        return $user->role === Role::Admin
            || (in_array($user->role, [Role::Coordinator, Role::Dean], true) && in_array($programId, self::programIds($user), true));
    }

    public function view(User $user, PlacementListSubmission $submission): bool
    {
        return $this->viewProgram($user, (int) $submission->program_id);
    }

    public function download(User $user, PlacementListSubmission $submission): bool
    {
        return $this->view($user, $submission);
    }

    /** Upload and submit: a coordinator of that program. */
    public function create(User $user, int $programId): bool
    {
        return $this->active($user) && $user->role === Role::Coordinator && in_array($programId, self::programIds($user), true);
    }

    /** Approve or return: a dean assigned to that program. */
    public function review(User $user, PlacementListSubmission $submission): bool
    {
        return $this->active($user) && $user->role === Role::Dean && in_array((int) $submission->program_id, self::programIds($user), true);
    }
}
