<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Who may chat with whom (InternMatch chat flow §6):
 * - Student: their program's practicum coordinators and their assigned HTE supervisor.
 * - Practicum coordinator: students and HTE supervisors of their programs, the dean, other coordinators of the program.
 * - HTE supervisor: their assigned interns and those interns' coordinators.
 * - Dean: the practicum coordinators (and other deans) of their programs.
 * A supervisor and a student may only share a conversation when the student is that supervisor's intern.
 */
class ChatDirectory
{
    public const ROLES = [Role::Student, Role::Coordinator, Role::Supervisor, Role::Dean];

    /** @return Collection<int, User> active accounts this person may message */
    public static function contacts(User $user): Collection
    {
        $ids = collect();
        $programs = fn (User $u) => DB::table('coordinator_program')->where('user_id', $u->id)->whereNull('removed_at')->pluck('program_id');
        $staff = fn ($programIds, array $roles) => DB::table('coordinator_program')->join('users', 'users.id', '=', 'coordinator_program.user_id')
            ->whereIn('program_id', $programIds)->whereNull('removed_at')->whereIn('users.role', $roles)->pluck('users.id');
        switch ($user->role) {
            case Role::Student:
                $enrolled = DB::table('student_enrollments')->join('students', 'students.id', '=', 'student_enrollments.student_id')
                    ->join('program_terms', 'program_terms.id', '=', 'student_enrollments.program_term_id')
                    ->where('students.user_id', $user->id)->where('student_enrollments.status', 'enrolled');
                $ids = $ids->merge($staff((clone $enrolled)->pluck('program_terms.program_id'), [Role::Coordinator->value]))
                    ->merge(DB::table('placements')->whereIn('student_enrollment_id', (clone $enrolled)->select('student_enrollments.id'))
                        ->whereIn('status', ['approved', 'active'])->whereNotNull('supervisor_id')->pluck('supervisor_id'));
                break;
            case Role::Coordinator:
                $mine = $programs($user);
                $ids = $ids->merge($staff($mine, [Role::Coordinator->value, Role::Dean->value]))
                    ->merge(DB::table('student_enrollments')->join('students', 'students.id', '=', 'student_enrollments.student_id')
                        ->join('program_terms', 'program_terms.id', '=', 'student_enrollments.program_term_id')
                        ->whereIn('program_terms.program_id', $mine)->where('student_enrollments.status', 'enrolled')->pluck('students.user_id'))
                    ->merge(DB::table('host_establishment_user')->whereIn('host_establishment_id', HostAccess::query($user)->select('id'))->pluck('user_id'));
                break;
            case Role::Supervisor:
                $interns = DB::table('placements')->where('supervisor_id', $user->id)->whereIn('status', ['approved', 'active']);
                $ids = $ids->merge(DB::table('student_enrollments')->join('students', 'students.id', '=', 'student_enrollments.student_id')
                    ->whereIn('student_enrollments.id', (clone $interns)->select('student_enrollment_id'))->pluck('students.user_id'))
                    ->merge($staff(DB::table('program_terms')->join('student_enrollments', 'student_enrollments.program_term_id', '=', 'program_terms.id')
                        ->whereIn('student_enrollments.id', (clone $interns)->select('student_enrollment_id'))->pluck('program_terms.program_id'), [Role::Coordinator->value]));
                break;
            case Role::Dean:
                $ids = $ids->merge($staff($programs($user), [Role::Coordinator->value, Role::Dean->value]));
                break;
            default:
                return collect();
        }

        return User::query()->whereIn('id', $ids->unique()->reject(fn ($id) => (int) $id === $user->id)->values())
            ->where('status', AccountStatus::Active->value)->whereIn('role', array_map(fn ($r) => $r->value, self::ROLES))
            ->orderBy('name')->get(['id', 'name', 'role', 'email']);
    }

    public static function canContact(User $from, User $to): bool
    {
        return self::contacts($from)->contains('id', $to->id);
    }

    /** A supervisor and a student may share a conversation only when the student is the supervisor's intern. */
    public static function compatible(User $a, User $b): bool
    {
        [$supervisor, $student] = $a->role === Role::Supervisor && $b->role === Role::Student ? [$a, $b]
            : ($b->role === Role::Supervisor && $a->role === Role::Student ? [$b, $a] : [null, null]);
        if (! $supervisor) {
            return true;
        }

        return DB::table('placements')->join('student_enrollments', 'student_enrollments.id', '=', 'placements.student_enrollment_id')
            ->join('students', 'students.id', '=', 'student_enrollments.student_id')
            ->where('placements.supervisor_id', $supervisor->id)->where('students.user_id', $student->id)
            ->whereIn('placements.status', ['approved', 'active', 'completed'])->exists();
    }
}
