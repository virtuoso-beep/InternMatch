<?php

namespace App\Services;

use App\Jobs\RefreshSemanticEmbedding;
use App\Models\Opportunity;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Keeps every unplaced student's recommendation list up to date without anyone pressing "Generate".
 * A list is made again only when it is missing, the student's skills or the internships changed (RecommendationFreshness),
 * or the internships the student can take changed (requirements approved, slots filled, an MOA started or ended).
 * It runs exactly like "Generate" on the student's behalf; real and test students stay apart as they always do.
 */
class AutoRecommendations
{
    public function __construct(private GenerateRecommendations $matching, private OpportunityEligibility $eligibility, private CohortAllocation $allocation) {}

    /** Every unplaced student of every open semester. @return array<string, int> what happened, by outcome */
    public function sweep(): array
    {
        $counts = ['generated' => 0, 'current' => 0, 'waiting' => 0, 'failed' => 0];
        $terms = ProgramTerm::query()->whereHas('academicTerm', fn ($q) => $q->where('is_active', true)->whereNull('archived_at'))
            ->whereHas('program', fn ($q) => $q->where('is_active', true))->with('program')->get();
        foreach ($terms as $term) {
            foreach ($this->allocation->needingPlacement($term) as $enrollment) {
                $counts[$this->refresh($enrollment)]++;
            }
        }

        return $counts;
    }

    /** One student: 'generated', 'current' (nothing changed), 'waiting' (no skills or not processed yet) or 'failed'. */
    public function refresh(StudentEnrollment $enrollment): string
    {
        $user = $enrollment->student?->user;
        if (! $user || $user->trashed() || $enrollment->status->value !== 'enrolled' || $enrollment->currentPlacement) {
            return 'current';
        }
        $state = RecommendationFreshness::forEnrollments(new EloquentCollection([$enrollment]))[$enrollment->id]['state'];
        if ($state === 'no_skills') {
            return 'waiting';
        }
        if (! app(SemanticEmbeddings::class)->cached($enrollment->student)) {
            // Skills saved but never processed (for example imported students): process them; the job then makes the list.
            Cache::add('auto-embed-student-'.$enrollment->student_id, true, now()->addMinutes(30)) && RefreshSemanticEmbedding::dispatch('student', $enrollment->student_id);

            return 'waiting';
        }
        if ($state === 'current' && $this->sameChoices($enrollment)) {
            return 'current';
        }
        try {
            $this->matching->generate($user, $enrollment);

            return 'generated';
        } catch (Throwable $e) {
            // Skills or internships still being processed, or the AI service is busy: the next run tries again.
            $waiting = str_contains($e->getMessage(), 'embeddings are') || str_contains($e->getMessage(), 'still processing');
            $waiting || Log::warning('Automatic recommendations failed', ['enrollment_id' => $enrollment->id, 'error' => $e->getMessage()]);

            return $waiting ? 'waiting' : 'failed';
        }
    }

    /** Are the internships the student can take now the same ones as in the saved list? */
    private function sameChoices(StudentEnrollment $enrollment): bool
    {
        $term = $enrollment->programTerm;
        $now = Opportunity::query()->where('academic_term_id', $term->academic_term_id)->where('status', 'published')
            ->whereHas('programs', fn ($q) => $q->whereKey($term->program_id))->get()
            ->filter(fn ($o) => $this->eligibility->inspect($enrollment, $o) !== null)->modelKeys();
        $generation = DB::table('recommendation_generations')->where('student_enrollment_id', $enrollment->id)->orderByDesc('generated_at')->orderByDesc('id')->value('generation_id');
        $saved = $generation ? DB::table('recommendations')->where('generation_id', $generation)->pluck('opportunity_id')->all() : [];
        sort($now);
        sort($saved);

        return $now === $saved;
    }
}
