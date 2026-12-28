<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Jobs\RefreshSemanticEmbedding;
use App\Models\AcademicTerm;
use App\Models\Opportunity;
use App\Services\Audit;
use App\Services\OpportunityManagement;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class OpportunityController extends Controller
{
    public function index(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Admin, Role::Coordinator, Role::Supervisor], true), 403);
        // Tabs and search apply to every opportunity in scope, not one page; the tab counts cover them all.
        $filters = $request->validate(['status' => ['nullable', 'in:draft,published,closed,archived'], 'search' => ['nullable', 'string', 'max:100']]);
        $search = trim($filters['search'] ?? '');
        // Current term: opportunities of open terms (or with no term). History (?period=history): closed terms only,
        // or one of them (?history_term_id=).
        $history = AcademicCalendar::wantsHistory($request);
        $pastTerm = (int) $request->query('history_term_id');
        $open = AcademicTerm::query()->where('is_active', true)->where('is_synthetic', SyntheticData::testView($request))->select('id');
        $base = fn () => SyntheticData::hide($request, OpportunityManagement::query($request->user()), 'opportunities.is_synthetic')
            ->when(! $history, fn ($q) => $q->where(fn ($q) => $q->whereNull('opportunities.academic_term_id')->orWhereIn('opportunities.academic_term_id', $open)))
            ->when($history, fn ($q) => $q->whereNotNull('opportunities.academic_term_id')->whereNotIn('opportunities.academic_term_id', $open)
                ->when($pastTerm > 0, fn ($q) => $q->where('opportunities.academic_term_id', $pastTerm)))
            ->when($search !== '', fn ($q) => $q->where(fn ($q) => $q->where('title', 'like', "%{$search}%")
                ->orWhereHas('hostEstablishment', fn ($h) => $h->where('name', 'like', "%{$search}%"))));
        $live = fn () => $base()->whereNull('archived_at');
        $counts = ['all' => $live()->count(), 'archived' => $base()->whereNotNull('archived_at')->count()]
            + $live()->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status')->all();
        $status = $filters['status'] ?? null;
        $query = match (true) {
            $status === 'archived' => $base()->whereNotNull('archived_at'),
            $status !== null => $live()->where('status', $status),
            $request->boolean('include_archived') => $base(),
            default => $live(),
        };

        return response()->json([...$query->with(['programs', 'competencies', 'hostEstablishment'])->orderByDesc('id')->paginate(50)->toArray(), 'counts' => $counts]);
    }

    /**
     * Copy a past term's opportunities into an open term as drafts (title, tasks, slots, programs, competencies), so
     * the coordinator does not retype them each semester. Opportunities already there (same company and title) and
     * those of archived companies are skipped. Test records follow "Include test data".
     */
    public function copyFromTerm(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $data = $request->validate(['from_term_id' => ['required', 'integer', 'exists:academic_terms,id'], 'to_term_id' => ['required', 'integer', 'exists:academic_terms,id', 'different:from_term_id']]);
        $target = AcademicTerm::query()->whereNull('archived_at')->where('is_active', true)->where('is_synthetic', SyntheticData::testView($request))->find($data['to_term_id']);
        abort_unless($target, 422, 'Opportunities can only be copied into an open term.');
        $sources = SyntheticData::hide($request, OpportunityManagement::query($request->user()), 'opportunities.is_synthetic')
            ->where('academic_term_id', $data['from_term_id'])->whereNull('opportunities.archived_at')
            ->whereHas('hostEstablishment', fn ($h) => $h->whereNull('archived_at'))
            ->with(['programs', 'competencies'])->get();
        $copied = 0;
        $skipped = 0;
        DB::transaction(function () use ($sources, $target, $request, &$copied, &$skipped) {
            foreach ($sources as $source) {
                $exists = Opportunity::query()->where('academic_term_id', $target->id)->where('host_establishment_id', $source->host_establishment_id)
                    ->where('title', $source->title)->exists();
                if ($exists) {
                    $skipped++;

                    continue;
                }
                $copy = $source->replicate(['archived_at', 'archived_by']);
                $copy->forceFill(['academic_term_id' => $target->id, 'status' => 'draft', 'starts_on' => null, 'ends_on' => null,
                    'source_id' => 'COPY-'.$source->id, 'is_synthetic' => (bool) $source->is_synthetic])->save();
                $copy->programs()->sync($source->programs->modelKeys());
                $copy->competencies()->sync($source->competencies->mapWithKeys(fn ($c) => [$c->id => ['minimum_level' => $c->pivot->minimum_level, 'is_required' => $c->pivot->is_required]])->all());
                Audit::record($request->user(), 'opportunity.copied_from_term', $copy, ['from_opportunity_id' => $source->id]);
                // The copy needs its own matching profile, as a saved opportunity gets one (OpportunityManagement::save).
                RefreshSemanticEmbedding::dispatch('opportunity', $copy->id)->afterCommit();
                $copied++;
            }
        });

        return response()->json(['copied' => $copied, 'skipped' => $skipped]);
    }

    public function store(Request $request)
    {
        return response()->json(['data' => OpportunityManagement::save($request->user(), $request->all())], 201);
    }

    public function update(Request $request, int $opportunity)
    {
        $record = OpportunityManagement::query($request->user())->findOrFail($opportunity);

        return response()->json(['data' => OpportunityManagement::save($request->user(), $request->all(), $record)]);
    }
}
