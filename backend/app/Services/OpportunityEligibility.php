<?php

namespace App\Services;

use App\Enums\EnrollmentStatus;
use App\Enums\MoaStatus;
use App\Enums\OpportunityStatus;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use Illuminate\Support\Facades\DB;

class OpportunityEligibility
{
    /**
     * A company that accepts only male or only female students: why this student cannot go there, or null when
     * they can. A student whose sex is not on record cannot go to such a company until it is recorded.
     */
    /**
     * SQL for saved recommendations (table "recommendations"): leaves out companies that do not accept the
     * student's sex, also in lists made before the company was marked male-only or female-only.
     */
    public const SAVED_SEX_FILTER = 'not exists (select 1 from opportunities as sx_o
        join host_establishments as sx_h on sx_h.id = sx_o.host_establishment_id
        join student_enrollments as sx_e on sx_e.id = recommendations.student_enrollment_id
        join students as sx_s on sx_s.id = sx_e.student_id
        where sx_o.id = recommendations.opportunity_id and sx_h.accepts_sex is not null
        and (sx_s.sex is null or sx_s.sex <> sx_h.accepts_sex))';

    public static function sexMismatch(StudentEnrollment $enrollment, HostEstablishment $host): ?string
    {
        $accepts = $host->accepts_sex;
        if (! in_array($accepts, ['male', 'female'], true)) {
            return null;
        }
        $sex = $enrollment->student?->sex;
        if ($sex === $accepts) {
            return null;
        }

        return $sex === null
            ? "{$host->name} accepts {$accepts} students only, and this student's gender is not recorded."
            : "{$host->name} accepts {$accepts} students only.";
    }

    /** Paperwork deliberately does not filter browsing or recommendations. */
    public function inspect(StudentEnrollment $enrollment, Opportunity $opportunity, ?int $exceptPlacementId = null): ?array
    {
        $programTerm = $enrollment->programTerm;
        $programId = $programTerm->program_id;
        if ($enrollment->status !== EnrollmentStatus::Enrolled || ! $programTerm->program->is_active
            || ! $programTerm->academicTerm->is_active
            || $opportunity->status !== OpportunityStatus::Published
            || $opportunity->archived_at !== null || $opportunity->hostEstablishment->archived_at !== null
            || $programTerm->academicTerm->archived_at !== null
            || ! $opportunity->hostEstablishment->is_active
            // In-campus training: every student attends it, so it is never offered as a choice.
            || $opportunity->hostEstablishment->in_campus
            // Male-only or female-only companies (for example the jail dormitories).
            || self::sexMismatch($enrollment, $opportunity->hostEstablishment) !== null
            || $opportunity->academic_term_id !== $programTerm->academic_term_id
            || ($opportunity->ends_on && $opportunity->ends_on->isBefore(today()))) {
            return null;
        }
        // The company's own requirements (spec follow-up: coordinator questionnaire F-6): year level and, when the
        // company asks for it, all pre-deployment requirements already approved.
        if ($opportunity->min_year_level && (int) $enrollment->year_level < $opportunity->min_year_level) {
            return null;
        }
        if ($opportunity->requires_cleared_requirements && app(PlacementReadiness::class)->unmetRequirements($enrollment) !== []) {
            return null;
        }
        $capacity = $opportunity->programs()->whereKey($programId)->first()?->pivot->capacity;
        $hostCapacity = DB::table('host_program_capacity')
            ->where('host_establishment_id', $opportunity->host_establishment_id)
            ->where('academic_term_id', $programTerm->academic_term_id)
            ->where('program_id', $programId)->value('capacity');
        if ($capacity === null || $hostCapacity === null) {
            return null;
        }
        $occupied = Placement::query()->whereIn('status', ['pending', 'approved', 'active', 'completed'])
            ->when($exceptPlacementId, fn ($q) => $q->whereKeyNot($exceptPlacementId))
            // Station rotation (BSCRIM): a slot is a seat for one week, so finished weeks free it again.
            ->when(Rotation::appliesTo($programTerm->program), fn ($q) => $q->where(fn ($w) => $w->whereNull('ends_on')->orWhereDate('ends_on', '>=', today())))
            ->whereHas('studentEnrollment.programTerm', fn ($query) => $query
                ->where('program_id', $programId)->where('academic_term_id', $programTerm->academic_term_id));
        $opportunityRemaining = (int) $capacity - (clone $occupied)->where('opportunity_id', $opportunity->id)->count();
        $hostRemaining = (int) $hostCapacity - (clone $occupied)->where('host_establishment_id', $opportunity->host_establishment_id)->count();
        if (min($opportunityRemaining, $hostRemaining) <= 0) {
            return null;
        }
        $moa = Moa::query()->where('host_establishment_id', $opportunity->host_establishment_id)
            ->where('status', MoaStatus::Active)->whereNull('archived_at')->whereDate('effective_on', '<=', today())
            ->whereDate('expires_on', '>=', today())
            ->whereHas('programs', fn ($programs) => $programs->whereKey($programId)) // spec §5: explicit coverage only
            // A real student counts only real agreements, a test student only test ones (Real never reads test data).
            ->where('is_synthetic', (bool) $enrollment->is_synthetic)
            ->orderByDesc('expires_on')->first();
        if (! $moa) {
            return null;
        }

        return ['program_id' => $programId, 'capacity_remaining' => min($opportunityRemaining, $hostRemaining),
            'opportunity_capacity_remaining' => $opportunityRemaining, 'host_capacity_remaining' => $hostRemaining,
            'moa_id' => $moa->id, 'moa_status' => $moa->status->value,
            'moa_effective_on' => $moa->effective_on->toDateString(), 'moa_expires_on' => $moa->expires_on->toDateString()];
    }
}
