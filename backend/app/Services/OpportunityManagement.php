<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Jobs\RefreshSemanticEmbedding;
use App\Models\AcademicTerm;
use App\Models\Opportunity;
use App\Models\User;
use App\Support\SyntheticData;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class OpportunityManagement
{
    public static function query(User $actor): Builder
    {
        $query = Opportunity::whereIn('host_establishment_id', HostAccess::query($actor)->select('id'));
        if ($actor->role === Role::Coordinator) {
            $query->whereHas('programs', fn ($program) => $program->whereIn('programs.id', $actor->programs()->select('programs.id')));
        }

        return $query;
    }

    public static function save(User $actor, array $input, ?Opportunity $opportunity = null): Opportunity
    {
        abort_unless($actor->status === AccountStatus::Active && in_array($actor->role, [Role::Admin, Role::Coordinator, Role::Supervisor], true), 403);
        $data = Validator::make($input, [
            'host_establishment_id' => ['required', 'integer'], 'academic_term_id' => ['required', 'integer', 'exists:academic_terms,id'],
            'title' => ['required', 'string', 'max:255'], 'description' => ['required', 'string', 'max:10000'],
            'tasks' => ['required', 'string', 'max:10000'], 'status' => ['required', Rule::in(['draft', 'published', 'closed'])],
            'starts_on' => ['nullable', 'date'], 'ends_on' => ['nullable', 'date', 'after_or_equal:starts_on'],
            // Schedule: working days and daily hours. The end may be earlier than the start (a night duty).
            'work_days' => ['nullable', 'array', 'max:7'], 'work_days.*' => ['required', 'distinct', Rule::in(array_keys(Opportunity::WORK_DAYS))],
            'daily_start' => ['nullable', 'required_with:daily_end', 'date_format:H:i'],
            'daily_end' => ['nullable', 'required_with:daily_start', 'date_format:H:i', 'different:daily_start'],
            'qualifications' => ['sometimes', 'nullable', 'string', 'max:2000'], 'min_year_level' => ['sometimes', 'nullable', 'integer', 'between:1,10'],
            'requires_cleared_requirements' => ['sometimes', 'boolean'],
            'programs' => ['required', 'array', 'min:1', 'max:100'],
            'programs.*.program_id' => ['required', 'integer', 'distinct', 'exists:programs,id'],
            'programs.*.capacity' => ['required', 'integer', 'min:0', 'max:100000'],
            'competency_ids' => ['present', 'array', 'max:100'], 'competency_ids.*' => ['required', 'integer', 'distinct', 'exists:competencies,id'],
            'capacity' => ['prohibited'],
        ], ['daily_start.required_with' => 'Enter the daily start time too.', 'daily_end.required_with' => 'Enter the daily end time too.',
            'daily_end.different' => 'The daily start and end times cannot be the same.'])->validate();
        if (array_key_exists('work_days', $data)) {
            // Kept in week order; no day chosen means the schedule is not set.
            $data['work_days'] = array_values(array_intersect(array_keys(Opportunity::WORK_DAYS), $data['work_days'] ?? [])) ?: null;
        }
        $host = HostAccess::query($actor)->findOrFail($data['host_establishment_id']);
        abort_if($host->archived_at !== null || $opportunity?->archived_at !== null, 409, 'Restore the archived record before changing it.');
        abort_if(AcademicTerm::whereKey($data['academic_term_id'])->whereNotNull('archived_at')->exists(), 422, 'The selected term is archived.');
        // A test opportunity goes only into a test semester, a real one only into a real semester.
        SyntheticData::ensureSameEnvironment($data['academic_term_id'], $opportunity ? (bool) $opportunity->is_synthetic : SyntheticData::savingAsTest());
        HostAccess::authorizePrograms($actor, array_column($data['programs'], 'program_id'));
        $saved = DB::transaction(function () use ($actor, $data, $opportunity, $host) {
            HostAccess::query($actor)->whereKey($host->id)->lockForUpdate()->firstOrFail();
            if ($opportunity) {
                $opportunity = self::query($actor)->lockForUpdate()->findOrFail($opportunity->id);
                HostAccess::authorizePrograms($actor, $opportunity->programs()->pluck('programs.id')->all());
            }
            if ($opportunity && ($opportunity->host_establishment_id !== $host->id || $opportunity->academic_term_id !== (int) $data['academic_term_id'])) {
                throw ValidationException::withMessages(['host_establishment_id' => 'The host and term of an existing opportunity cannot be changed.']);
            }
            $pivot = [];
            foreach ($data['programs'] as $program) {
                $hostCapacity = DB::table('host_program_capacity')->where('host_establishment_id', $host->id)
                    ->where('academic_term_id', $data['academic_term_id'])->where('program_id', $program['program_id'])->value('capacity');
                if ($hostCapacity === null || $program['capacity'] > $hostCapacity) {
                    throw ValidationException::withMessages(['programs' => 'Confirm host capacity for each program and term before assigning opportunity slots.']);
                }
                $pivot[$program['program_id']] = ['capacity' => $program['capacity']];
            }
            if ($opportunity) {
                foreach ($opportunity->placements()->whereIn('status', ['pending', 'approved', 'active', 'completed'])->get()->groupBy(fn ($placement) => $placement->studentEnrollment->programTerm->program_id) as $programId => $placements) {
                    if (($pivot[$programId]['capacity'] ?? 0) < $placements->count()) {
                        throw ValidationException::withMessages(['programs' => 'Capacity and program eligibility must preserve recorded placements.']);
                    }
                }
            }
            $attributes = array_diff_key($data, ['programs' => true, 'competency_ids' => true]);
            // Compatibility total only; eligibility and allocation always use the per-program rows.
            $attributes['capacity'] = array_sum(array_column($data['programs'], 'capacity'));
            $record = $opportunity ?? new Opportunity;
            // An automatic opening edited by hand becomes the coordinator's own: slot changes on the company no
            // longer rewrite it, and it still covers its programs so no second automatic opening appears.
            if (str_starts_with((string) $record->source_id, 'AUTO-')) {
                $record->forceFill(['source_id' => 'EDITED-'.$record->source_id]);
            }
            $record->fill($attributes)->save();
            $record->programs()->sync($pivot);
            // Each new competency must be on the list of one of the opportunity's programs (one already saved may stay).
            // A real opportunity takes real skills only.
            $testTerm = (bool) AcademicTerm::whereKey($record->academic_term_id)->value('is_synthetic');
            $allowed = DB::table('program_competencies')->join('competencies', 'competencies.id', '=', 'program_competencies.competency_id')
                ->whereIn('program_id', array_keys($pivot))->when(! $testTerm, fn ($q) => $q->where('competencies.is_synthetic', false))->pluck('competency_id')
                ->merge($opportunity ? $opportunity->competencies()->pluck('competencies.id') : [])->map(fn ($id) => (int) $id)->all();
            if (array_diff(array_map('intval', $data['competency_ids']), $allowed) !== []) {
                throw ValidationException::withMessages(['competency_ids' => 'Choose competencies of the selected programs only.']);
            }
            $record->competencies()->sync($data['competency_ids']);
            Audit::record($actor, $opportunity ? 'opportunity.updated' : 'opportunity.created', $record, ['programs' => $data['programs']]);

            return $record;
        });

        if (config('matching.enabled')) {
            RefreshSemanticEmbedding::dispatch('opportunity', $saved->id)->afterCommit();
        }
        // A hand-made opening takes over its programs from the company's automatic one (no company listed twice).
        if (! str_starts_with((string) $saved->source_id, 'AUTO-')) {
            AutoOpenings::sync($saved->host_establishment_id, $saved->academic_term_id, $actor);
        }

        return $saved->load(['programs', 'competencies']);
    }
}
