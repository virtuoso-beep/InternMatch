<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\Endorsement;
use App\Models\Program;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Who may see and manage endorsement letters, and which students a letter can cover.
 *
 * Coordinators manage letters of their own programs (coordinator_program rows of users whose role is
 * coordinator, so a dean assigned to the same programs is never treated as a coordinator). Deans see their
 * programs' letters read-only. Host supervisors see the endorsed students of their hosts, never the file.
 * Students see the letter that covers them. Test (synthetic) data is never listed.
 */
class Endorsements
{
    /** Program ids the user manages as a coordinator (empty for every other role). */
    public static function coordinatorPrograms(User $user): Collection
    {
        if ($user->role !== Role::Coordinator || $user->status !== AccountStatus::Active) {
            return collect();
        }

        return $user->programs()->where('programs.is_active', true)->pluck('programs.id');
    }

    /** Letters the user may read: coordinators and deans by program; admins see none (no change for admins). */
    public static function visible(User $user): Builder
    {
        $query = Endorsement::query();
        if ($user->status !== AccountStatus::Active || ! in_array($user->role, [Role::Coordinator, Role::Dean], true)) {
            return $query->whereRaw('1 = 0');
        }

        return $query->whereIn('program_id', $user->programs()->where('programs.is_active', true)->select('programs.id'));
    }

    /**
     * Students a letter for this host, program and term can cover. The letter is sent before placement, so this is
     * every enrolled student of the program and term who is not placed at another company (students already placed
     * here stay listed). Real letters list real students only; a letter to a TEST company (Test data switch on)
     * lists test students only, so test and real records never mix.
     */
    /**
     * @param  bool  $test  a test company: only test students
     * @param  bool  $withTest  "Include test data" is on: test students can be endorsed to a real company too
     */
    public static function candidates(int $hostId, int $programId, int $termId, bool $test = false, bool $withTest = false): Collection
    {
        $current = ['pending', 'approved', 'active'];
        $endorsedHere = DB::table('endorsement_student as s')->join('endorsements as e', 'e.id', '=', 's.endorsement_id')
            ->where('e.host_establishment_id', $hostId)->pluck('s.student_enrollment_id')->flip();

        // Station rotation (BSCRIM): interns move to another company every week, so being placed at another
        // station does not stop a letter to this one.
        $rotation = Rotation::appliesTo(Program::find($programId));

        return StudentEnrollment::query()
            // Strictly one environment: test students of test semesters, or real students of real semesters.
            ->where('student_enrollments.is_synthetic', $test)
            ->where('student_enrollments.status', 'enrolled')
            ->whereHas('programTerm', fn ($q) => $q->where('program_id', $programId)->where('academic_term_id', $termId))
            ->whereHas('programTerm.academicTerm', fn ($t) => $t->where('is_synthetic', $test))
            ->when(! $rotation, fn ($q) => $q->whereDoesntHave('placements', fn ($p) => $p->whereIn('status', $current)->where('host_establishment_id', '<>', $hostId)))
            ->with(['student.user' => fn ($q) => $q->withTrashed(), 'placements' => fn ($q) => $q->whereIn('status', $current)])
            ->get()
            ->map(fn (StudentEnrollment $e) => ['id' => $e->id, 'name' => $e->student->user?->name ?? 'Archived student account',
                'student_number' => $e->student->student_number, 'placed_here' => $e->placements->where('host_establishment_id', $hostId)->isNotEmpty(),
                'endorsed_here' => $endorsedHere->has($e->id)])
            ->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values();
    }

    /**
     * Why students of the program are missing from the list, so an empty list can be explained: test students
     * in this term, students placed at another company, and students who are only in test terms.
     */
    public static function notListed(int $hostId, int $programId, ?int $termId, bool $test = true): array
    {
        $program = StudentEnrollment::query()->whereHas('programTerm', fn ($q) => $q->where('program_id', $programId));
        $inTerm = (clone $program)->whereHas('programTerm', fn ($q) => $q->where('academic_term_id', $termId ?? 0));

        return [
            // Real data never looks at test data: no test counts there.
            'test_students' => $test ? (clone $inTerm)->where('student_enrollments.is_synthetic', true)->count() : 0,
            'placed_elsewhere' => Rotation::appliesTo(Program::find($programId)) ? 0 : (clone $inTerm)->where('student_enrollments.is_synthetic', false)
                ->whereHas('placements', fn ($q) => $q->whereIn('status', ['pending', 'approved', 'active'])->where('host_establishment_id', '<>', $hostId))->count(),
            'in_test_terms' => $test ? (clone $program)->whereHas('programTerm.academicTerm', fn ($q) => $q->where('is_synthetic', true))->count() : 0,
        ];
    }

    /** The latest letter covering an enrollment, if any. */
    public static function covering(int $enrollmentId): ?Endorsement
    {
        return Endorsement::whereIn('id', DB::table('endorsement_student')->where('student_enrollment_id', $enrollmentId)->select('endorsement_id'))
            ->where('dean_status', 'approved')->latest('received_on')->latest('id')->first();
    }

    /**
     * Enrollment id => received date of a letter that is uploaded but still waiting for the Dean (not approved, not
     * returned). Shown as "Waiting for the Dean" instead of "Not yet submitted"; it counts only after approval.
     */
    public static function waitingOn(array $enrollmentIds): array
    {
        return DB::table('endorsement_student as s')->join('endorsements as e', 'e.id', '=', 's.endorsement_id')
            ->whereIn('s.student_enrollment_id', $enrollmentIds)->where('e.dean_status', 'pending')
            ->selectRaw('s.student_enrollment_id, MAX(e.received_on) as received_on')->groupBy('s.student_enrollment_id')
            ->pluck('received_on', 'student_enrollment_id')->all();
    }

    /** Enrollment id => received date, for many enrollments at once (requirement tracking). */
    public static function receivedOn(array $enrollmentIds): array
    {
        return DB::table('endorsement_student as s')->join('endorsements as e', 'e.id', '=', 's.endorsement_id')
            ->whereIn('s.student_enrollment_id', $enrollmentIds)->where('e.dean_status', 'approved')
            ->selectRaw('s.student_enrollment_id, MAX(e.received_on) as received_on')->groupBy('s.student_enrollment_id')
            ->pluck('received_on', 'student_enrollment_id')->all();
    }
}
