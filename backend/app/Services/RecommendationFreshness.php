<?php

namespace App\Services;

use App\Models\Opportunity;
use App\Models\Student;
use App\Models\StudentEnrollment;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Is a student's saved recommendation list still current? It never changes the ranking; it only says when a
 * list should be generated again, and why a list is empty.
 *
 *  - no_skills: the student has saved no skills, so nothing can be generated yet.
 *  - missing:   no list was ever generated.
 *  - outdated:  the student's skills changed, or an internship for the program and term was added or changed,
 *               after the list was made.
 *  - current:   none of the above.
 */
final class RecommendationFreshness
{
    /**
     * @param  Collection<int, StudentEnrollment>  $enrollments  with programTerm loaded
     * @return array<int, array{state: string, reasons: list<string>, generated_at: ?string}>
     */
    public static function forEnrollments(Collection $enrollments): array
    {
        if ($enrollments->isEmpty()) {
            return [];
        }
        $enrollments->loadMissing('programTerm');
        $generated = DB::table('recommendation_generations')->whereIn('student_enrollment_id', $enrollments->modelKeys())
            ->groupBy('student_enrollment_id')->selectRaw('student_enrollment_id as id, MAX(generated_at) as at')->pluck('at', 'id');
        $studentIds = $enrollments->pluck('student_id')->unique()->values();
        $skills = DB::table('student_competencies')->whereIn('student_id', $studentIds)
            ->groupBy('student_id')->selectRaw('student_id, COUNT(*) as n')->pluck('n', 'student_id');
        $skillsChanged = DB::table('embeddings')->where('owner_type', (new Student)->getMorphClass())->whereIn('owner_id', $studentIds)
            ->groupBy('owner_id')->selectRaw('owner_id, MAX(generated_at) as at')->pluck('at', 'owner_id');
        // Latest change to an internship of each program and term (added, edited, published or closed).
        $internshipsChanged = [];
        foreach ($enrollments->pluck('programTerm')->unique('id') as $term) {
            $internshipsChanged[$term->id] = Opportunity::query()->where('academic_term_id', $term->academic_term_id)
                ->whereHas('programs', fn ($q) => $q->whereKey($term->program_id))->max('updated_at');
        }

        $result = [];
        foreach ($enrollments as $enrollment) {
            $at = $generated[$enrollment->id] ?? null;
            $reasons = [];
            if (! ($skills[$enrollment->student_id] ?? 0)) {
                $state = 'no_skills';
                $reasons[] = 'No skills saved yet.';
            } elseif ($at === null) {
                $state = 'missing';
                $reasons[] = 'No recommendations generated yet.';
            } else {
                if (($skillsChanged[$enrollment->student_id] ?? null) > $at) {
                    $reasons[] = 'Skills changed after the list was made.';
                }
                if (($internshipsChanged[$enrollment->program_term_id] ?? null) > $at) {
                    $reasons[] = 'Internships were added or changed after the list was made.';
                }
                $state = $reasons ? 'outdated' : 'current';
            }
            $result[$enrollment->id] = ['state' => $state, 'reasons' => $reasons, 'generated_at' => $at];
        }

        return $result;
    }

    /** Plain reasons why a student's list is empty (no internship can take them right now). */
    public static function whyEmpty(StudentEnrollment $enrollment, OpportunityEligibility $eligibility): array
    {
        $term = $enrollment->programTerm;
        if (! $term->academicTerm->is_active) {
            return ['Your semester is closed. Ask your coordinator which semester you are in now.'];
        }
        $published = Opportunity::query()->where('academic_term_id', $term->academic_term_id)->where('status', 'published')
            ->whereNull('archived_at')->whereHas('programs', fn ($q) => $q->whereKey($term->program_id))->get();
        if ($published->isEmpty()) {
            return ['No internship has been published for your program this semester yet. Check again later.'];
        }
        $open = $published->filter(fn ($o) => $eligibility->inspect($enrollment, $o) !== null)->count();
        if ($published->every(fn ($o) => $o->ends_on && $o->ends_on->isBefore(today()))) {
            return ['The internships listed for your program this semester have already ended. Ask your coordinator.'];
        }
        // The usual reason: the companies take only students whose pre-deployment requirements are all approved.
        $unmet = $open === 0 && $published->contains('requires_cleared_requirements', true) ? app(PlacementReadiness::class)->unmetRequirements($enrollment) : [];
        if ($unmet !== []) {
            return ['The companies take students whose requirements are all approved. Still to finish: '.implode(', ', $unmet).'.'];
        }
        if ($open === 0) {
            return [$published->count().' '.($published->count() === 1 ? 'internship is' : 'internships are')
                .' listed for your program, but none can take a student right now: the slots are full or the company\'s Memorandum of Agreement is not valid today. Ask your coordinator.'];
        }

        return [];
    }
}
