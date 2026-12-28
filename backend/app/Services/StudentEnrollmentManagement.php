<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\EnrollmentStatus;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;

class StudentEnrollmentManagement
{
    /**
     * Remove a student added by mistake. Only while nothing has happened yet: the account was never activated and no
     * document, placement, time log, endorsement, evaluation, chat message or other record points to the enrollment.
     * The enrollment goes; the student record and account go too when this was their only enrollment (the account is
     * deleted when nothing points to it, else archived), so the Student ID and e-mail can be entered again correctly
     * in the same world (test or real). Records of the other world are never read or touched. Audited.
     *
     * @return array{removed: list<string>}
     */
    public static function removeMistake(User $actor, StudentEnrollment $enrollment, array $input): array
    {
        return DB::transaction(function () use ($actor, $enrollment, $input) {
            $record = StudentEnrollment::query()->with(['student.user' => fn ($q) => $q->withTrashed(), 'programTerm'])->lockForUpdate()->findOrFail($enrollment->id);
            Gate::forUser($actor)->authorize('update', $record);
            $data = Validator::make($input, ['reason' => ['required', 'string', 'min:3', 'max:2000']])->validate();
            $student = $record->student;
            $user = $student?->user;
            $refuse = fn (string $why) => throw ValidationException::withMessages(['reason' => $why.' Use Withdraw instead; the record and its history are kept.']);
            if ($user && $user->status !== AccountStatus::Pending) {
                $refuse('This student already activated the account, so it cannot be removed.');
            }
            $uses = ImportUndo::usedBy('student_enrollments', $record->id, ['conversations'], []);
            if ($uses) {
                $refuse('This enrollment already has records ('.implode(', ', $uses).').');
            }
            $onlyEnrollment = $student && ! $student->enrollments()->whereKeyNot($record->id)->exists();
            if ($onlyEnrollment && ($uses = ImportUndo::usedBy('students', $student->id, [], ['student_enrollments' => [$record->id]]))) {
                $refuse('This student already has records ('.implode(', ', $uses).').');
            }
            $snapshot = ['reason' => $data['reason'], 'student_number' => $student?->student_number, 'name' => $user?->name, 'email' => $user?->email,
                'test_data' => (bool) $record->is_synthetic, 'program_term_id' => $record->program_term_id];
            Audit::record($actor, 'student.removed_as_mistake', $record, $snapshot, $record->programTerm->program_id);

            $removed = ['enrollment'];
            DB::table('conversations')->where('student_enrollment_id', $record->id)->delete();
            DB::table('student_enrollments')->where('id', $record->id)->delete();
            if ($onlyEnrollment) {
                DB::table('students')->where('id', $student->id)->delete();
                $removed[] = 'student record';
                if ($user && ! $user->student()->exists()) {
                    DB::table('account_activations')->where('user_id', $user->id)->delete();
                    if (ImportUndo::usedBy('users', $user->id, ['user_profiles', 'account_activations'], ['students' => [$student->id]]) === []) {
                        DB::table('user_profiles')->where('user_id', $user->id)->delete();
                        DB::table('notifications')->where('notifiable_type', User::class)->where('notifiable_id', $user->id)->delete();
                        $user->forceDelete();
                        $removed[] = 'account';
                    } else {
                        $user->delete(); // archived: something still points to the account
                        $removed[] = 'account (archived)';
                    }
                }
            }

            return ['removed' => $removed];
        });
    }

    public static function withdraw(User $actor, StudentEnrollment $enrollment, array $input): StudentEnrollment
    {
        return DB::transaction(function () use ($actor, $enrollment, $input) {
            $record = StudentEnrollment::query()->lockForUpdate()->findOrFail($enrollment->id);
            Gate::forUser($actor)->authorize('update', $record);
            $data = Validator::make($input, ['reason' => ['required', 'string', 'max:2000']])->validate();
            if ($record->status !== EnrollmentStatus::Enrolled || $record->placements()->exists()) {
                throw ValidationException::withMessages(['reason' => 'Only an enrolled student with no placement history can be withdrawn here.']);
            }
            $record->update(['status' => EnrollmentStatus::Withdrawn]);
            Audit::record($actor, 'student.withdrawn', $record, $data, $record->programTerm->program_id);

            return $record;
        });
    }

    public static function update(User $actor, StudentEnrollment $enrollment, array $input): StudentEnrollment
    {
        return DB::transaction(function () use ($actor, $enrollment, $input) {
            $record = StudentEnrollment::query()->lockForUpdate()->findOrFail($enrollment->id);
            Gate::forUser($actor)->authorize('update', $record);
            $data = Validator::make($input, [
                'year_level' => ['required', 'integer', 'min:1', 'max:99'],
                'enrolled_on' => ['required', 'date'],
                'target_completion_on' => ['nullable', 'date', 'after_or_equal:enrolled_on'],
                // Sex as recorded by the school: decides male-only and female-only companies.
                'sex' => ['sometimes', 'nullable', 'in:male,female'],
            ])->validate();
            if ($record->status !== EnrollmentStatus::Enrolled) {
                throw ValidationException::withMessages(['year_level' => 'Closed enrollment records cannot be edited.']);
            }
            if (array_key_exists('sex', $data)) {
                $student = $record->student;
                if ($student->sex !== $data['sex']) {
                    Audit::record($actor, 'student.sex_updated', $student, ['before' => $student->sex, 'after' => $data['sex']], $record->programTerm->program_id);
                    $student->forceFill(['sex' => $data['sex']])->save();
                }
                unset($data['sex']);
            }
            // Identity, program, hours and placement status are never accepted from this form.
            $before = $record->only(array_keys($data));
            $record->update($data);
            Audit::record($actor, 'student.enrollment_updated', $record,
                ['before' => $before, 'after' => $record->only(array_keys($data))], $record->programTerm->program_id);

            return $record;
        });
    }
}
