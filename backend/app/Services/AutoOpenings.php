<?php

namespace App\Services;

use App\Jobs\RefreshSemanticEmbedding;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Opportunity;
use App\Models\User;
use App\Support\AcademicCalendar;
use Illuminate\Support\Facades\DB;

/**
 * Openings made automatically from a company's slots, so the coordinator only manages companies (HTEs).
 *
 * For each company and open semester there is at most one automatic opening (source_id AUTO-{host}-{term}). It
 * covers every program the company has slots for in that semester, with the same number of slots. A program that a
 * hand-made published or draft opening of the same company and semester already covers is left out, so a company is never
 * listed twice. With no slots left the automatic opening is closed, never deleted (its placements stay).
 * Students still see it only when the company has a valid MOA for their program (OpportunityEligibility).
 */
class AutoOpenings
{
    public static function sourceId(int $hostId, int $termId): string
    {
        return 'AUTO-'.$hostId.'-'.$termId;
    }

    /**
     * A semester that has begun but has no company slots yet gets the slots of the most recent earlier semester of the
     * same environment (real or test), so its automatic openings appear without anyone entering them. Only companies
     * that are active and not archived are carried, and a semester that already has any slots is never changed. The
     * coordinator can change or remove any carried slot. Returns the number of company and program pairs carried.
     */
    public static function carryForward(): int
    {
        $today = AcademicCalendar::today();
        $carried = 0;
        $begun = AcademicTerm::query()->where('is_active', true)->whereNull('archived_at')->whereDate('starts_on', '<=', $today)->get();
        foreach ($begun as $term) {
            if (DB::table('host_program_capacity')->where('academic_term_id', $term->id)->exists()) {
                continue;
            }
            $source = AcademicTerm::query()->where('is_synthetic', $term->is_synthetic)->whereNull('archived_at')
                ->where('starts_on', '<', $term->starts_on->toDateString())
                ->whereExists(fn ($q) => $q->select(DB::raw(1))->from('host_program_capacity')->whereColumn('host_program_capacity.academic_term_id', 'academic_terms.id'))
                ->orderByDesc('starts_on')->first();
            if (! $source) {
                continue;
            }
            $rows = DB::table('host_program_capacity as c')->join('host_establishments as h', 'h.id', '=', 'c.host_establishment_id')
                ->where('c.academic_term_id', $source->id)->where('c.capacity', '>', 0)
                ->whereNull('h.archived_at')->where('h.is_active', true)->where('h.is_synthetic', $term->is_synthetic)
                ->get(['c.host_establishment_id', 'c.program_id', 'c.capacity']);
            if ($rows->isEmpty()) {
                continue;
            }
            DB::transaction(function () use ($rows, $term, $source) {
                DB::table('host_program_capacity')->insert($rows->map(fn ($r) => [
                    'host_establishment_id' => $r->host_establishment_id, 'program_id' => $r->program_id, 'academic_term_id' => $term->id,
                    'capacity' => $r->capacity, 'created_at' => now(), 'updated_at' => now(),
                ])->all());
                DB::table('audit_logs')->insert(['actor_id' => null, 'program_id' => null, 'action' => 'company_slots.carried_forward',
                    'subject_type' => (new AcademicTerm)->getMorphClass(), 'subject_id' => $term->id,
                    'changes' => json_encode(['from_term_id' => $source->id, 'pairs' => $rows->count()], JSON_THROW_ON_ERROR),
                    'created_at' => now(), 'is_synthetic' => (bool) $term->is_synthetic]);
            });
            $carried += $rows->count();
        }

        return $carried;
    }

    /** Sync every open semester of one company. */
    public static function syncHost(HostEstablishment $host, ?User $actor = null, bool $create = true): void
    {
        $terms = DB::table('host_program_capacity')->where('host_establishment_id', $host->id)->pluck('academic_term_id')
            ->merge(Opportunity::query()->where('host_establishment_id', $host->id)->where('source_id', 'like', 'AUTO-%')->pluck('academic_term_id'))
            ->unique();
        foreach ($terms as $termId) {
            self::sync($host->id, (int) $termId, $actor, $create);
        }
    }

    /** Sync every company of every open semester (backfill). Returns how many openings were created or changed. */
    public static function syncAll(?User $actor = null): int
    {
        $changed = 0;
        $pairs = DB::table('host_program_capacity')->select('host_establishment_id', 'academic_term_id')->distinct()->get();
        foreach ($pairs as $pair) {
            $changed += self::sync((int) $pair->host_establishment_id, (int) $pair->academic_term_id, $actor) ? 1 : 0;
        }

        return $changed;
    }

    /** Returns true when the automatic opening was created or changed. */
    /**
     * $create false only refreshes an existing automatic opening (company profile edits), so an opening the
     * coordinator deleted comes back only when the company's slots are saved again.
     */
    public static function sync(int $hostId, int $termId, ?User $actor = null, bool $create = true): bool
    {
        $term = AcademicTerm::find($termId);
        $host = HostEstablishment::find($hostId);
        // Past or archived semesters keep what they had.
        if (! $term || ! $host || ! $term->is_active || $term->archived_at !== null) {
            return false;
        }
        $auto = Opportunity::query()->where('source_id', self::sourceId($hostId, $termId))->first();
        $covered = DB::table('opportunity_program')->join('opportunities', 'opportunities.id', '=', 'opportunity_program.opportunity_id')
            ->where('opportunities.host_establishment_id', $hostId)->where('opportunities.academic_term_id', $termId)
            ->whereIn('opportunities.status', ['published', 'draft'])->whereNull('opportunities.archived_at')
            ->when($auto, fn ($q) => $q->where('opportunities.id', '!=', $auto->id))
            ->pluck('opportunity_program.program_id')->all();
        $slots = DB::table('host_program_capacity')->where('host_establishment_id', $hostId)->where('academic_term_id', $termId)
            ->where('capacity', '>', 0)->whereNotIn('program_id', $covered)->pluck('capacity', 'program_id')->map(fn ($c) => (int) $c)->all();
        // An in-campus company stays open: it is required training, shown to students as required, never as a choice
        // (OpportunityEligibility keeps it out of recommendations and placements).
        $open = $slots !== [] && $host->archived_at === null && $host->is_active;

        // Archived by the coordinator: left as it is.
        if ($auto?->archived_at !== null) {
            return false;
        }
        if (! $auto && (! $open || ! $create)) {
            return false;
        }
        // Fully replaced by the coordinator's own opening and never used: removed, so no empty copy is left behind.
        if ($auto && $slots === [] && $covered !== [] && ! self::used($auto)) {
            DB::transaction(function () use ($auto) {
                $auto->programs()->detach();
                $auto->competencies()->detach();
                $auto->delete();
            });
            if ($actor) {
                Audit::record($actor, 'opportunity.auto_removed', $auto, ['reason' => 'replaced by a hand-made opening']);
            }

            return true;
        }
        $text = self::text($host);
        $attributes = ['title' => $text['title'], 'description' => $text['description'], 'tasks' => $text['tasks'],
            'status' => $open ? 'published' : 'closed', 'capacity' => array_sum($slots)];
        $before = $auto ? [['title' => $auto->title, 'description' => $auto->description, 'tasks' => $auto->tasks,
            'status' => $auto->status?->value ?? (string) $auto->status, 'capacity' => (int) $auto->capacity], $auto->programs()->pluck('opportunity_program.capacity', 'programs.id')->map(fn ($c) => (int) $c)->sortKeys()->all()] : null;
        ksort($slots);
        if ($before !== null && $before[0] == $attributes && ($before[1] == $slots || ! $open)) {
            return false;
        }

        $record = DB::transaction(function () use ($auto, $attributes, $slots, $open, $hostId, $termId, $term) {
            // forceFill: source_id and the keys are not mass-assignable on Opportunity.
            $record = $auto ?? (new Opportunity)->forceFill(['host_establishment_id' => $hostId, 'academic_term_id' => $termId,
                'source_id' => self::sourceId($hostId, $termId), 'requires_cleared_requirements' => false]);
            $record->forceFill($attributes + ['is_synthetic' => (bool) $term->is_synthetic])->save();
            if ($open) {
                $record->programs()->sync(collect($slots)->map(fn ($c) => ['capacity' => $c])->all());
            }

            return $record;
        });
        if ($actor) {
            Audit::record($actor, $auto ? 'opportunity.auto_updated' : 'opportunity.auto_created', $record, ['slots' => $slots, 'status' => $attributes['status']]);
        }
        if ($open && config('matching.enabled')) {
            RefreshSemanticEmbedding::dispatch('opportunity', $record->id)->afterCommit();
        }

        return true;
    }

    private static function used(Opportunity $opening): bool
    {
        return DB::table('placements')->where('opportunity_id', $opening->id)->exists()
            || DB::table('recommendations')->where('opportunity_id', $opening->id)->exists()
            || DB::table('opportunity_interests')->where('opportunity_id', $opening->id)->exists()
            || DB::table('placement_proposal_items')->where('opportunity_id', $opening->id)->exists();
    }

    /** Words for the opening, taken only from what is saved on the company. */
    private static function text(HostEstablishment $host): array
    {
        $about = trim(implode('. ', array_filter([$host->industry, $host->description])));

        return [
            'title' => mb_substr('Practicum at '.$host->name, 0, 255),
            'description' => mb_substr($about !== '' ? $about : $host->name, 0, 10000),
            'tasks' => mb_substr('Practicum work at '.$host->name.($host->industry ? ' ('.$host->industry.')' : '').'.', 0, 10000),
        ];
    }
}
