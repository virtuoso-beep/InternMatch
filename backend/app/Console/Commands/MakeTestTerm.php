<?php

namespace App\Console\Commands;

use App\Jobs\RefreshSemanticEmbedding;
use App\Models\Opportunity;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Services\ProgramRequirementTemplates;
use App\Support\AcademicCalendar;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Opens a TEST semester for one program so the whole journey can be tried from the start, without real records.
 * Everything it creates is test data (is_synthetic = 1), hidden unless the Test data switch is on:
 * the term, the program's term (with its requirement list), slots and one published opportunity at each
 * test company whose Memorandum of Agreement covers the program today. Running it again changes nothing.
 */
class MakeTestTerm extends Command
{
    protected $signature = 'internmatch:make-test-term
        {program : Program code, for example BSA}
        {--code= : Term code (default SYN-<PROGRAM>-<year>-T)}
        {--starts= : First day (default today)}
        {--ends= : Last day (default 120 days from today)}
        {--slots=5 : Slots per company}';

    protected $description = 'Open a test semester for a program, with test companies, slots and opportunities';

    public function handle(): int
    {
        $program = Program::where('code', strtoupper((string) $this->argument('program')))->firstOrFail();
        if (! $program->required_ojt_hours) {
            $this->error('Set the program\'s required hours first.');

            return self::FAILURE;
        }
        $today = AcademicCalendar::today();
        $starts = $this->option('starts') ?: $today;
        $ends = $this->option('ends') ?: now(config('internmatch.timezone'))->addDays(120)->toDateString();
        $code = $this->option('code') ?: 'SYN-'.$program->code.'-'.substr($starts, 0, 4).'-T';
        $slots = max(1, (int) $this->option('slots'));

        $summary = DB::transaction(function () use ($program, $today, $starts, $ends, $code, $slots) {
            $termId = DB::table('academic_terms')->where('code', $code)->value('id') ?? DB::table('academic_terms')->insertGetId([
                'code' => $code, 'academic_year' => substr($starts, 0, 4).'-'.(substr($starts, 0, 4) + 1),
                'name' => $program->code.' test semester '.substr($starts, 0, 4), 'starts_on' => $starts, 'ends_on' => $ends,
                'is_active' => true, 'is_synthetic' => true, 'created_at' => now(), 'updated_at' => now(),
            ]);
            $programTerm = ProgramTerm::firstOrCreate(['program_id' => $program->id, 'academic_term_id' => $termId], ['required_minutes' => $program->required_ojt_hours * 60]);
            DB::table('program_terms')->where('id', $programTerm->id)->update(['is_synthetic' => true]);
            if (! DB::table('program_term_requirements')->where('program_term_id', $programTerm->id)->exists()) {
                ProgramRequirementTemplates::apply($programTerm);
            }

            // Test companies whose agreement covers this program today.
            $hosts = DB::table('host_establishments as h')->join('moas as m', 'm.host_establishment_id', '=', 'h.id')
                ->join('moa_program as mp', 'mp.moa_id', '=', 'm.id')
                ->where('h.is_synthetic', true)->whereNull('h.archived_at')->where('h.is_active', true)
                ->where('mp.program_id', $program->id)->where('m.status', 'active')->whereNull('m.archived_at')
                ->where('m.effective_on', '<=', $today)->where('m.expires_on', '>=', $today)
                ->groupBy('h.id', 'h.name')->selectRaw('h.id, h.name, MAX(m.expires_on) as expires_on')->get();

            $opportunities = 0;
            foreach ($hosts as $host) {
                DB::table('host_program_capacity')->updateOrInsert(
                    ['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => $termId],
                    ['capacity' => $slots, 'updated_at' => now(), 'created_at' => now()],
                );
                if (Opportunity::where('host_establishment_id', $host->id)->where('academic_term_id', $termId)->exists()) {
                    continue;
                }
                $source = Opportunity::where('host_establishment_id', $host->id)->whereHas('programs', fn ($q) => $q->whereKey($program->id))
                    ->with(['programs', 'competencies'])->latest('id')->first();
                if (! $source) {
                    continue;
                }
                $copy = $source->replicate(['source_id', 'archived_at', 'archived_by']);
                $copy->forceFill([
                    'academic_term_id' => $termId, 'status' => 'published', 'capacity' => $slots, 'is_synthetic' => true,
                    'starts_on' => $starts, 'ends_on' => min($ends, $host->expires_on),
                ])->save();
                $copy->programs()->attach($program->id, ['capacity' => $slots]);
                foreach ($source->competencies as $competency) {
                    $copy->competencies()->attach($competency->id, ['minimum_level' => $competency->pivot->minimum_level, 'is_required' => $competency->pivot->is_required]);
                }
                // The matching text (title, description, tasks, skills) is turned into a vector in the background;
                // until it exists, generating recommendations says "still processing".
                RefreshSemanticEmbedding::dispatch('opportunity', $copy->id)->afterCommit();
                $opportunities++;
            }

            return ['term' => $code, 'companies' => $hosts->count(), 'opportunities' => $opportunities,
                'requirements' => DB::table('program_term_requirements')->where('program_term_id', $programTerm->id)->count()];
        });

        $this->info("Test semester {$summary['term']} is open for {$program->code} ({$starts} to {$ends}).");
        $this->line("  Requirements: {$summary['requirements']}");
        $this->line("  Test companies with slots: {$summary['companies']}");
        $this->line("  New published opportunities: {$summary['opportunities']}");
        $this->comment('Everything is test data: turn the Test data switch on to see it.');

        return self::SUCCESS;
    }
}
