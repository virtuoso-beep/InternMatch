<?php

namespace App\Console\Commands;

use App\Enums\AccountStatus;
use App\Models\User;
use App\Services\Audit;
use App\Services\CoordinatorWorkbook;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Smalot\PdfParser\Parser;

/**
 * Imports a BS Criminology batch from the coordinator's folder (--batch=1, 2 or 3).
 * - Batch 2 (AY 2025-2026 2nd Semester) sets everything up in the test term SYN-BSA-2025-2.
 * - Batch 1 (AY 2025-2026 1st Semester) is the same 40 students' first 270 hours: its rotation weeks go into the
 *   same student records as Batch 2 (one record for both semesters, 270 + 270 = 540 hours), reusing the companies,
 *   MOAs, supervisors and opportunities.
 * - Batch 3 (AY 2026-2027 1st Semester, in progress) sets BSCRIM up as a REAL program in the current semester (540 hours,
 *   requirements, health checks) with 42 TEST students: completed weeks with hours, the current week active, the
 *   assigned (future) week left for the coordinator, and students not yet placed without a placement.
 * The 9 companies (HTEs) are REAL records; everything else is test data (is_synthetic = 1): MOAs, supervisors,
 * opportunities, students, weekly placements (one company per rotation week), hours, journals, monitoring records,
 * evaluations, endorsement letters and requirement files. Hours and journals are read from the students' own weekly
 * accomplishment report PDFs. Everything is checked first; any problem stops the import before a row is written.
 * Dry run unless --apply. It refuses to run twice (the BSCRIM term already exists).
 */
class ImportBscrimBatch extends Command
{
    protected $signature = 'internmatch:import-bscrim-batch
        {--dir= : Folder that holds the batch folder (and BSCRIM_MOA for batch 2)}
        {--batch=2 : 1, 2 or 3}
        {--coordinator= : User id of the real BSCRIM practicum coordinator (approver and letter uploader)}
        {--apply : Write the records (otherwise a dry run)}';

    protected $description = 'Import a BSCRIM batch (real companies, test students and records); dry run unless --apply';

    private const TERM_CODE = 'SYN-BSA-2025-2'; // AY 2025-2026 Second Semester (test term)

    /** Per batch: folder, workbook, report year, document folder, hours column, academic term and enrollment date. */
    private const BATCHES = [
        1 => ['folder' => 'BSCRIM_Batch1_AY2025-2026_First_Semester', 'book' => 'BSCRIM_test_Data_Batch1_AY2025-2026_1st_Sem.xlsx', 'year' => 2025,
            'docs' => 'bscrim-batch1/', 'hours' => 'Accumulated Hours (final)', 'term' => self::TERM_CODE, 'enrolled' => '2026-01-12'],
        2 => ['folder' => 'BSCRIM_Batch2_AY2025-2026_Second_Semester', 'book' => 'BSCRIM_test_Data_Batch2_AY2025-2026_2nd_Sem.xlsx', 'year' => 2026,
            'docs' => 'bscrim-batch2/', 'hours' => 'Accumulated Hours (final)', 'term' => self::TERM_CODE, 'enrolled' => '2026-01-12'],
        3 => ['folder' => 'BSCRIM_Batch3_AY2026-2027_First_Semester', 'book' => 'BSCRIM_test_Data_Batch3_AY2026-2027_1st_Sem.xlsx', 'year' => 2026,
            'docs' => 'bscrim-batch3/', 'hours' => 'Accumulated Hours (as of Dec 8, 2026)', 'term' => 'TERM-7495cg', 'enrolled' => '2026-08-10'],
    ];

    private int $batch = 2;

    private array $cfg = [];

    private const TZ = 'Asia/Manila';

    private array $errors = [];

    private array $report = [];

    /** New test students whose e-mail is already used by another test account: e-mail with the student number added. */
    private array $emails = [];

    /** Batch 3: students who worked Monday of the current week (in the hours "as of" date, no weekly report yet). */
    private array $currentDay = [];

    /** Hours carried in from the previous semester: the revised batch 2 file counts on from batch 1's 270 (540 in all). */
    private float $carry = 0.0;

    public function handle(): int
    {
        $root = rtrim((string) $this->option('dir'), '/');
        $this->batch = (int) $this->option('batch');
        $this->cfg = self::BATCHES[$this->batch] ?? [];
        if (! $this->cfg) {
            $this->error('--batch must be 1, 2 or 3.');

            return self::FAILURE;
        }
        $batch = $root.'/'.$this->cfg['folder'];
        $book = $batch.'/02_Records/'.$this->cfg['book'];
        $coordinator = User::find((int) $this->option('coordinator'));
        $program = DB::table('programs')->where('code', 'BSCRIM')->first();
        $term = DB::table('academic_terms')->where('code', $this->cfg['term'])->first();
        if (! is_file($book) || ! $coordinator || $coordinator->role->value !== 'coordinator' || ! $program || ! $term) {
            $this->error('Give --dir (the BSCRIM folder) and --coordinator (the BSCRIM coordinator user id). Program BSCRIM and term '.$this->cfg['term'].' must exist.');

            return self::FAILURE;
        }
        $existing = DB::table('program_terms')->where('program_id', $program->id)->where('academic_term_id', $term->id)->first();
        $stop = match ($this->batch) {
            1 => ! $existing || $existing->source_id !== 'BSCRIM-B2' ? 'Import batch 2 first; batch 1 goes into the same student records.'
                : (DB::table('placements')->where('source_id', 'like', 'PL-CR1-%')->exists() ? 'Batch 1 is already imported; nothing was imported again.' : null),
            default => $existing ? 'BSCRIM is already set up for this term; nothing was imported again.' : null,
        };
        if ($stop) {
            $this->error($stop);

            return self::FAILURE;
        }
        $sheets = $this->workbook($book);
        $plan = $this->check($sheets, $batch, $root);
        if ($this->errors) {
            $this->error('Import stopped; nothing was written:');
            foreach (array_slice(array_unique($this->errors), 0, 60) as $error) {
                $this->line(' - '.$error);
            }

            return self::FAILURE;
        }
        if ($this->option('apply')) {
            DB::transaction(fn () => $this->write($sheets, $plan, $program, $term, $coordinator));
        }
        $this->line(json_encode(['mode' => $this->option('apply') ? 'applied' : 'dry run (nothing changed)', ...$this->report], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));

        return self::SUCCESS;
    }

    /** @return array<string, list<array<string, string>>> every sheet as rows keyed by the header */
    private function workbook(string $path): array
    {
        $out = [];
        foreach (IOFactory::load($path)->getAllSheets() as $sheet) {
            $rows = array_values(array_filter($sheet->toArray(null, true, true, false), fn ($r) => array_filter($r, fn ($c) => $c !== null && $c !== '')));
            $header = array_map(fn ($h) => trim((string) $h), $rows[0] ?? []);
            $out[$sheet->getTitle()] = array_map(fn ($r) => array_combine($header, array_map(fn ($c) => CoordinatorWorkbook::text($c), array_slice(array_pad($r, count($header), ''), 0, count($header)))), array_slice($rows, 1));
        }

        return $out;
    }

    private function day(string $value): string
    {
        return CarbonImmutable::parse($value, self::TZ)->toDateString();
    }

    /** One weekly accomplishment report: its days (date, activity, time in/out, hours), learnings and challenges. */
    private function report(Parser $parser, string $file, int $year): array
    {
        $text = str_replace("\r", '', $parser->parseFile($file)->getText());
        $start = strpos($text, "Date\tActivities");
        $end = strpos($text, 'TOTAL', (int) $start);
        if ($start === false || $end === false) {
            $this->errors[] = basename(dirname($file, 2)).'/'.basename($file).': the daily table was not found';

            return ['days' => [], 'learnings' => '', 'challenges' => ''];
        }
        $days = [];
        $current = null;
        foreach (array_slice(explode("\n", substr($text, $start, $end - $start)), 1) as $line) {
            if (preg_match('/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\t?(.*)$/', $line, $m)) {
                // A first-semester report that runs into January belongs to the next year.
                $y = $year + (in_array($m[2], ['Jan', 'Feb'], true) && $this->batch !== 2 ? 1 : 0);
                $current = ['date' => CarbonImmutable::parse("{$m[2]} {$m[3]} {$y}", self::TZ)->toDateString(), 'activity' => $m[4]];
                $line = '';
            } elseif ($current !== null) {
                $current['activity'] .= ' '.$line;
            }
            if ($current !== null && preg_match('/(\d{1,2}:\d{2} [AP]M|—)\t(\d{1,2}:\d{2} [AP]M|—)\t([\d.]+)\s*$/u', $current['activity'], $t)) {
                $current['activity'] = trim(preg_replace('/\s+/', ' ', substr($current['activity'], 0, -strlen($t[0]))));
                $days[] = [...$current, 'in' => $t[1] === '—' ? null : $t[1], 'out' => $t[2] === '—' ? null : $t[2], 'hours' => (float) $t[3]];
                $current = null;
            }
        }
        $section = function (string $from, string $to) use ($text) {
            $a = strpos($text, $from);
            $b = $a === false ? false : strpos($text, $to, $a);

            return $a === false || $b === false ? '' : trim(preg_replace('/\s+/', ' ', substr($text, $a + strlen($from), $b - $a - strlen($from))));
        };

        return ['days' => $days, 'learnings' => $section('LEARNINGS AND INSIGHTS', 'CHALLENGES ENCOUNTERED'), 'challenges' => $section('CHALLENGES ENCOUNTERED', 'Prepared by:')];
    }

    /** Validates every sheet and every weekly report; returns what write() needs. */
    private function check(array $S, string $batch, string $root): array
    {
        $students = collect($S['Students Records'])->keyBy('Student ID');
        $htes = collect($S['HTE Records'])->keyBy('HTE ID');
        $locations = collect($S['HTE Locations (approx)'])->keyBy('HTE ID');
        $opportunities = collect($S['HTE Opportunities'])->keyBy('HTE ID');
        $moas = collect($S['MOA Records'])->filter(fn ($m) => str_starts_with($m['MOA No.'], 'UMTC-'))->keyBy('HTE ID');
        $placements = collect($S['Placement Records']);
        $monitoring = collect($S['Monitoring Records']);
        $this->carry = $this->batch === 2 && $monitoring->max(fn ($m) => (float) $m['Completed / Accumulated Hours']) > 270 ? 270.0 : 0.0;
        foreach ($monitoring as $m) {
            foreach (['Attendance / Participation', 'Weekly / Periodic Reports', 'Completion Status', 'Monitoring Record ID'] as $f) {
                mb_strlen($this->short((string) $m[$f])) <= 40 || $this->errors[] = "{$m['Monitoring Record ID']}: {$f} is over 40 characters: {$m[$f]}";
            }
        }
        foreach ($students as $id => $s) {
            preg_match('/^\d{6}$/', (string) $id) || $this->errors[] = "student {$id}: not a 6-digit student number";
            preg_match('/^09\d{9}$/', preg_replace('/\D/', '', $s['Contact Number'])) || $this->errors[] = "student {$id}: contact number";
            filter_var($s['emails'], FILTER_VALIDATE_EMAIL) || $this->errors[] = "student {$id}: e-mail";
            if ($this->batch === 1) {
                // Batch 1 is the same students as batch 2: their test record must already be there, with the same e-mail.
                DB::table('student_enrollments as e')->join('program_terms as p', 'p.id', '=', 'e.program_term_id')->join('students as s', 's.id', '=', 'e.student_id')
                    ->join('users as u', 'u.id', '=', 's.user_id')->where('p.source_id', 'BSCRIM-B2')->where('s.student_number', $id)->where('u.email', $s['emails'])
                    ->where('e.is_synthetic', true)->exists() || $this->errors[] = "student {$id}: no matching batch 2 test record";

                continue;
            }
            if ($taken = DB::table('users')->where('email', $s['emails'])->first(['is_synthetic'])) {
                // Two different test students can get the same generated e-mail; a real account is never touched.
                $taken->is_synthetic ? $this->emails[$id] = Str::replaceFirst('@', '.'.$id.'@', $s['emails']) : $this->errors[] = "student {$id}: e-mail already used by a real account";
                isset($this->emails[$id]) && DB::table('users')->where('email', $this->emails[$id])->exists() && $this->errors[] = "student {$id}: e-mail already used by an account";
            }
            DB::table('students')->where('student_number', $id)->exists() && $this->errors[] = "student {$id}: student number already in the system";
        }
        foreach ($htes as $code => $h) {
            $locations->has($code) && $opportunities->has($code) || $this->errors[] = "{$code}: location or opportunity missing";
            $this->batch === 2
                ? DB::table('host_establishments')->where('name', $h['HTE Name'])->exists() && $this->errors[] = "{$code}: a company with this name already exists"
                : DB::table('host_establishments')->where('source_id', $code)->where('name', $h['HTE Name'])->where('is_synthetic', false)->exists() || $this->errors[] = "{$code}: the real company record is missing";
            ($h['MOA Status'] === 'Not applicable') === ! $moas->has($code) || $this->errors[] = "{$code}: MOA status and MOA records disagree";
        }
        $moaFiles = [];
        foreach ($this->batch === 2 ? $moas : [] as $code => $m) {
            $moaFiles[$code] = glob($root.'/BSCRIM_MOA/'.$code.'_MOA_*.pdf')[0] ?? null;
            $moaFiles[$code] || $this->errors[] = "{$code}: MOA PDF not found";
        }
        $folders = [];
        foreach (glob($batch.'/01_Requirements/Students/GROUP-*/*', GLOB_ONLYDIR) as $dir) {
            $folders[substr(basename($dir), 0, 6)] = $dir;
        }
        $parser = new Parser;
        $weeks = [];
        $totals = [];
        $absent = 0;
        foreach ($placements as $p) {
            $sid = $p['Student ID'];
            $students->has($sid) && $htes->has($p['HTE ID']) || $this->errors[] = "{$p['Placement ID']}: unknown student or company";
            [$from, $to] = array_map(fn ($d) => $this->day(trim($d)), explode(' - ', $p['Week Dates']));
            $n = (int) preg_replace('/\D/', '', $p['Rotation Week']);
            if ($p['Placement Status'] !== 'Completed') {
                // Current or assigned week (batch 3): no report yet.
                in_array($p['Placement Status'], ['Ongoing', 'Assigned'], true) || $this->errors[] = "{$p['Placement ID']}: unknown status {$p['Placement Status']}";
                $weeks[$p['Placement ID']] = ['from' => $from, 'to' => $to, 'week' => $n, 'file' => null, 'report' => null, 'status' => $p['Placement Status']];

                continue;
            }
            $file = ($folders[$sid] ?? '').sprintf('/5_Weekly_Accomplishment_Reports/Week_%02d.pdf', $n);
            if (! is_file($file)) {
                $this->errors[] = "{$sid} week {$n}: weekly report PDF missing";

                continue;
            }
            $report = $this->report($parser, $file, $this->cfg['year']);
            $hours = array_sum(array_column($report['days'], 'hours'));
            $outside = array_filter($report['days'], fn ($d) => $d['date'] < $from || $d['date'] > $to);
            $outside && $this->errors[] = "{$sid} week {$n}: a day in the report is outside {$from} to {$to}";
            $mon = $monitoring->first(fn ($m) => $m['Student ID'] === $sid && $m['Rotation Week'] === $p['Rotation Week']);
            $prev = $n === 1 ? $this->carry : (float) ($monitoring->first(fn ($m) => $m['Student ID'] === $sid && $m['Rotation Week'] === 'Week '.($n - 1))['Completed / Accumulated Hours'] ?? 0);
            $mon && abs(((float) $mon['Completed / Accumulated Hours'] - $prev) - $hours) < 0.01 || $this->errors[] = "{$sid} week {$n}: report hours {$hours} do not match the monitoring record";
            $absent += count(array_filter($report['days'], fn ($d) => $d['in'] === null));
            $totals[$sid] = ($totals[$sid] ?? 0) + $hours;
            $weeks[$p['Placement ID']] = ['from' => $from, 'to' => $to, 'week' => $n, 'file' => $file, 'report' => $report, 'status' => 'Completed'];
        }
        $makeup = [];
        foreach ($monitoring->where('Rotation Week', 'Make-up') as $m) {
            $sid = $m['Student ID'];
            $file = ($folders[$sid] ?? '').'/5_Weekly_Accomplishment_Reports/Make-up_Duty.pdf';
            if (! is_file($file)) {
                $this->errors[] = "{$sid}: make-up report PDF missing";

                continue;
            }
            $report = $this->report($parser, $file, $this->cfg['year']);
            $hours = array_sum(array_column($report['days'], 'hours'));
            $totals[$sid] = ($totals[$sid] ?? 0) + $hours;
            $makeup[$sid] = ['file' => $file, 'report' => $report, 'monitoring' => $m, 'from' => min(array_column($report['days'], 'date')), 'to' => max(array_column($report['days'], 'date'))];
        }
        foreach ($students as $sid => $s) {
            $gap = (float) $s[$this->cfg['hours']] - ($totals[$sid] ?? 0) - $this->carry;
            if ($this->batch === 3 && abs($gap - 6) < 0.01) {
                $this->currentDay[$sid] = true; // Monday of the current week, before its weekly report

                continue;
            }
            abs($gap) < 0.01 || $this->errors[] = "{$sid}: reports add up to ".($totals[$sid] ?? 0).', the student sheet says '.$s[$this->cfg['hours']];
            if ($s['Internship Status'] === 'Not Yet Placed') {
                continue; // not placed yet: requirement files may still be missing
            }
            foreach (['1_Resume.pdf', '2_Application_Letter.pdf', '3_Institutional_Requirements.pdf'] as $f) {
                is_file(($folders[$sid] ?? '').'/'.$f) || $this->errors[] = "{$sid}: {$f} missing";
            }
        }
        $letters = [];
        foreach ($htes->keys() as $code) {
            $letters[$code] = glob($batch.'/01_Requirements/Endorsement_Letters_per_HTE/'.$code.'_*.pdf')[0]
                ?? glob($batch.'/01_Requirements/Students/*/*/4_Endorsement_Letters/Week_*_'.$code.'.pdf')[0] ?? null;
            $letters[$code] || $this->errors[] = "{$code}: endorsement letter PDF not found";
        }
        $this->report['source'] = ['students' => $students->count(), 'companies_real' => $htes->count(), 'moas_test' => $moas->count(), 'weekly_placements' => $placements->count(),
            'make_up_placements' => count($makeup), 'weeks_by_status' => array_count_values(array_column($weeks, 'status')),
            'days_worked' => array_sum(array_map(fn ($w) => count(array_filter($w['report']['days'] ?? [], fn ($d) => $d['in'] !== null)), $weeks))
                + array_sum(array_map(fn ($m) => count($m['report']['days']), $makeup)), 'absent_days' => $absent,
            'hours_per_student' => array_count_values(array_map('strval', $totals)), 'monitoring_records' => $monitoring->count(),
            'supervisor_evaluations' => count($S['Practicum Evaluation Scores']), 'hte_evaluations' => count($S['HTE Evaluation Scores']),
            'endorsement_letters' => count($letters), 'current_week_first_day_logged' => count($this->currentDay), 'emails_with_student_number' => array_keys($this->emails), 'letters_from_student_copies' => array_keys(array_filter($letters, fn ($f) => str_contains((string) $f, '/Students/')))];

        return compact('students', 'htes', 'locations', 'opportunities', 'moas', 'moaFiles', 'placements', 'monitoring', 'folders', 'weeks', 'makeup', 'letters');
    }

    private function document(int $uploader, string $source, string $path): int
    {
        $bytes = file_get_contents($source);
        Storage::disk('local')->put($path, $bytes);

        return DB::table('documents')->insertGetId(['uploaded_by' => $uploader, 'disk' => 'local', 'path' => $path, 'original_name' => basename($source),
            'mime_type' => 'application/pdf', 'size_bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'is_synthetic' => true, 'created_at' => now(), 'updated_at' => now()]);
    }

    private function at(string $date, string $time): CarbonImmutable
    {
        return CarbonImmutable::parse($date.' '.$time, self::TZ)->utc();
    }

    private function competency(string $name, int $programId): int
    {
        $name = trim($name);
        $id = DB::table('competencies')->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])->value('id')
            ?? DB::table('competencies')->insertGetId(['code' => 'CR-'.Str::upper(Str::slug($name)).'-'.Str::lower(Str::random(4)), 'name' => Str::ucfirst($name), 'description' => null,
                'is_active' => true, 'is_synthetic' => true, 'source_id' => 'BSCRIM-B2', 'created_at' => now(), 'updated_at' => now()]);
        if (! DB::table('program_competencies')->where('program_id', $programId)->where('competency_id', $id)->exists()) {
            DB::table('program_competencies')->insert(['program_id' => $programId, 'competency_id' => $id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $id;
    }

    private function write(array $S, array $plan, object $program, object $term, User $coordinator): void
    {
        $now = now();
        $ts = ['created_at' => $now, 'updated_at' => $now];
        $syn = ['is_synthetic' => true];
        $dir = $this->cfg['docs'];
        $count = fn (string $key) => $this->report['written'][$key] = ($this->report['written'][$key] ?? 0) + 1;
        $enrolledOn = $this->cfg['enrolled'];
        $completed = collect($plan['weeks'])->where('status', 'Completed');
        $firstDay = $completed->min('from');
        $lastDay = $completed->max('to');

        if ($this->batch === 1) {
            // Same students as batch 2: reuse their records, the companies, MOAs, supervisors and opportunities.
            $programTermId = DB::table('program_terms')->where('program_id', $program->id)->where('academic_term_id', $term->id)->value('id');
            $host = $moa = $supervisor = $opportunity = $enrollment = $userOf = [];
            foreach ($plan['htes'] as $code => $h) {
                $host[$code] = DB::table('host_establishments')->where('source_id', $code)->where('is_synthetic', false)->value('id');
                $moa[$code] = DB::table('moas')->where('host_establishment_id', $host[$code])->where('is_synthetic', true)->orderByDesc('id')->value('id');
                $supervisor[$code] = DB::table('users')->where('source_id', $code.'-SUP')->where('is_synthetic', true)->value('id');
                $opportunity[$code] = DB::table('opportunities')->where('host_establishment_id', $host[$code])->where('academic_term_id', $term->id)->where('is_synthetic', true)->value('id');
                DB::table('opportunities')->where('id', $opportunity[$code])->update(['starts_on' => $firstDay, 'description' => DB::raw("REPLACE(description, '270-hour practicum.', '270-hour practicum (each semester; 540 hours in all).')"), 'updated_at' => $now]);
            }
            foreach ($plan['students'] as $sid => $s) {
                $row = DB::table('student_enrollments as e')->join('students as s', 's.id', '=', 'e.student_id')->where('e.program_term_id', $programTermId)->where('s.student_number', $sid)->first(['e.id', 's.user_id']);
                $enrollment[$sid] = $row->id;
                $userOf[$sid] = $row->user_id;
            }
            // The internal (school-run) site's test MOA must cover this semester too.
            DB::table('moas')->where('id', $moa['HTE-CR-009'])->where('reference_number', 'like', 'TEST-INTERNAL-%')->where('effective_on', '>', $firstDay)->update(['effective_on' => $firstDay, 'updated_at' => $now]);
        } else {
            // Program term: 540 required hours (the program's setting), health checks before deployment, weekly reports.
            // Batch 3 is the current real semester, so its program setup is REAL; batch 2 sits in the test term.
            $real = $this->batch === 3;
            $programTermId = DB::table('program_terms')->insertGetId(['program_id' => $program->id, 'academic_term_id' => $term->id, 'required_minutes' => (int) $program->required_ojt_hours * 60,
                'program_features' => json_encode(['report_every_weeks' => 1, 'clearances' => ['medical', 'neuro', 'fitness', 'drug'], 'rotation_areas' => []]), 'source_id' => 'BSCRIM-B'.$this->batch,
                ...$ts, 'is_synthetic' => ! $real]);
            $count($real ? 'program_setup_real' : 'program_setup_test');
            $requirements = [];
            foreach ([23 => 'resume', 24 => 'letter', 25 => 'institutional', 3 => 'endorsement'] as $typeId => $key) {
                $requirements[$key] = DB::table('program_term_requirements')->insertGetId(['program_term_id' => $programTermId, 'requirement_type_id' => $typeId, 'is_required' => true, 'required_before_deployment' => true, ...$ts]);
            }

            // Companies (REAL), their test MOAs, test supervisors, capacity and test opportunities.
            $host = $moa = $supervisor = $opportunity = [];
            foreach ($plan['htes'] as $code => $h) {
                $loc = $plan['locations'][$code];
                if ($real) {
                    $host[$code] = DB::table('host_establishments')->where('source_id', $code)->where('is_synthetic', false)->value('id');
                    $moa[$code] = DB::table('moas')->where('host_establishment_id', $host[$code])->where('is_synthetic', true)->orderByDesc('id')->value('id');
                    $supervisor[$code] = DB::table('users')->where('source_id', $code.'-SUP')->where('is_synthetic', true)->value('id');
                    DB::table('moas')->where('id', $moa[$code])->where('reference_number', 'like', 'TEST-INTERNAL-%')->where('expires_on', '<', $term->ends_on)->update(['expires_on' => $term->ends_on, 'updated_at' => $now]);
                } else {
                    $host[$code] = DB::table('host_establishments')->insertGetId(['code' => $code, 'name' => $h['HTE Name'], 'industry' => $h['Industry / Business Type'], 'address' => $h['HTE Address'],
                        'city' => 'Tagum City', 'latitude' => round((float) $loc['Latitude'], 7), 'longitude' => round((float) $loc['Longitude'], 7), 'contact_name' => $h['Addressed To (Head of Office)'],
                        'description' => $h['Industry / Business Type'].'. Rotation code '.$h['Rotation Code'].'. Location: '.$loc['Precision'].'.', 'is_active' => $h['HTE Status'] === 'Active',
                        'is_synthetic' => false, 'source_id' => $code, ...$ts]);
                    $count('companies_real');
                    if ($m = $plan['moas'][$code] ?? null) {
                        $moa[$code] = DB::table('moas')->insertGetId(['host_establishment_id' => $host[$code], 'reference_number' => $m['MOA No.'], 'status' => 'active',
                            'effective_on' => $this->day($m['Effective']), 'expires_on' => $this->day($m['Valid Until']), 'notes' => 'Test data. Term: '.$m['Term'].'.',
                            'document_id' => $this->document($coordinator->id, $plan['moaFiles'][$code], $dir.'moa/'.basename($plan['moaFiles'][$code])), 'is_institution_wide' => false, 'source_id' => $m['MOA No.'], ...$ts, ...$syn]);
                        DB::table('moa_program')->insert(['moa_id' => $moa[$code], 'program_id' => $program->id, ...$ts]);
                        $count('moas_test');
                    } else {
                        // The source marks this site "MOA not applicable" (school-run). Placements still need an MOA, so add a labelled internal test one with no file.
                        $moa[$code] = DB::table('moas')->insertGetId(['host_establishment_id' => $host[$code], 'reference_number' => 'TEST-INTERNAL-'.$code, 'status' => 'active',
                            'effective_on' => $term->starts_on, 'expires_on' => '2030-12-31', 'notes' => 'Test data. Internal site: no MOA in the source file (MOA not applicable), so it does not expire within the test period.',
                            'document_id' => null, 'is_institution_wide' => false, 'source_id' => 'TEST-INTERNAL-'.$code, ...$ts, ...$syn]);
                        DB::table('moa_program')->insert(['moa_id' => $moa[$code], 'program_id' => $program->id, ...$ts]);
                        $count('moas_internal_test');
                    }
                    $supervisor[$code] = DB::table('users')->insertGetId(['name' => 'Test Supervisor - '.$h['HTE Name'], 'email' => Str::lower($code).'.supervisor@internmatch.test', 'role' => 'supervisor',
                        'status' => AccountStatus::Active->value, 'email_verified_at' => $now, 'password' => Hash::make(Str::random(64)), 'must_change_password' => false, 'source_id' => $code.'-SUP', ...$ts, ...$syn]);
                    DB::table('host_establishment_user')->insert(['host_establishment_id' => $host[$code], 'user_id' => $supervisor[$code], ...$ts]);
                    $count('supervisors_test');
                }
                DB::table('host_program_capacity')->insert(['host_establishment_id' => $host[$code], 'program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => (int) $h['Internship Capacity'], ...$ts]);
                $o = $plan['opportunities'][$code];
                $opportunity[$code] = DB::table('opportunities')->insertGetId(['host_establishment_id' => $host[$code], 'academic_term_id' => $term->id, 'title' => $o['Internship Opportunity / Training Area'],
                    'description' => $o['Internship Opportunity / Training Area'].' at '.$h['HTE Name'].'. '.$o['Required Hours / Duration'].'.', 'tasks' => $o['Internship Duties / Tasks'],
                    'qualifications' => $o['Required Qualifications'].'. Other requirements: '.$o['Other Requirements'].'.', 'min_year_level' => 4, 'requires_cleared_requirements' => true,
                    'capacity' => (int) $o['Available Slots'], 'status' => 'closed', 'starts_on' => $firstDay, 'ends_on' => collect($plan['weeks'])->max('to'),
                    'source_id' => $o['Opportunity ID'].($real ? '-B3' : ''), ...$ts, ...$syn]);
                DB::table('opportunity_program')->insert(['opportunity_id' => $opportunity[$code], 'program_id' => $program->id, 'capacity' => (int) $o['Available Slots'], ...$ts]);
                foreach (array_unique(array_filter(array_map('trim', explode(';', $o['Required Skills / Competencies'])))) as $skill) {
                    DB::table('opportunity_competency')->insert(['opportunity_id' => $opportunity[$code], 'competency_id' => $this->competency($skill, $program->id), 'is_required' => true, ...$ts]);
                }
                $count('opportunities_test');
            }

            // Students (test): account, profile, enrollment with health checks, skills, requirement files.
            $enrollment = $userOf = [];
            $check = fn (string $status) => $status === 'pending' ? ['status' => 'pending'] : ['status' => 'cleared', 'by' => $coordinator->name, 'at' => $this->at($enrolledOn, '08:00')->toIso8601String()];
            $approvedAt = $this->at($enrolledOn, '10:00');
            foreach ($plan['students'] as $sid => $s) {
                $eligible = ($s['Internship Eligibility'] ?? 'Eligible') === 'Eligible';
                $state = fn (?string $value) => $value === null || $value === 'Submitted' ? 'cleared' : 'pending';
                $uid = $userOf[$sid] = DB::table('users')->insertGetId(['name' => $s['Student Name'], 'email' => $this->emails[$sid] ?? $s['emails'], 'role' => 'student', 'status' => AccountStatus::Active->value,
                    'email_verified_at' => $now, 'password' => Hash::make(Str::random(64)), 'must_change_password' => false, 'source_id' => $sid, ...$ts, ...$syn]);
                $studentId = DB::table('students')->insertGetId(['user_id' => $uid, 'student_number' => $sid,
                    'sex' => in_array(strtolower(trim((string) $s['Sex'])), ['male', 'female'], true) ? strtolower(trim((string) $s['Sex'])) : null,
                    'source_id' => $sid, ...$ts, ...$syn]);
                $certificates = array_map(fn ($c) => ['name' => $c, 'issuer' => null, 'year' => null], array_values(array_filter(array_map('trim', explode(';', $s['Certifications / Relevant Training'])))));
                DB::table('user_profiles')->insert(['user_id' => $uid, 'contact_number' => preg_replace('/\D/', '', $s['Contact Number']), 'address' => $s['Student Address'],
                    'certificates' => $certificates ? json_encode($certificates) : null,
                    'bio' => 'Section '.$s['Section'].($s['Rotation Group'] ? ', rotation group '.$s['Rotation Group'] : ', not yet in a rotation group').'. Sex: '.$s['Sex'].'.', ...$ts]);
                $enrollment[$sid] = DB::table('student_enrollments')->insertGetId(['student_id' => $studentId, 'program_term_id' => $programTermId, 'year_level' => (int) $s['Year Level'],
                    'required_minutes' => (int) $program->required_ojt_hours * 60, 'status' => 'enrolled', 'enrolled_on' => $enrolledOn, 'academic_eligibility_confirmed' => $eligible,
                    'eligibility_confirmed_by' => $eligible ? $coordinator->id : null, 'eligibility_confirmed_at' => $eligible ? $approvedAt : null,
                    'eligibility_note' => $s['Rotation Group'] ? 'Group '.$s['Rotation Group'] : 'Eligibility pending',
                    'clearances' => json_encode(['medical' => $check($state($s['Medical Certificate (with laboratory exams)'] ?? null)), 'neuro' => $check($state($s['Neuro-Psychological Exam'] ?? null)),
                        'fitness' => $check($eligible ? 'cleared' : 'pending'), 'drug' => $check($state($s['Drug Test'] ?? null))]),
                    'source_id' => $sid, ...$ts, ...$syn]);
                foreach (array_unique(array_filter(array_map('trim', explode(';', $s['Skills / Competencies'])))) as $skill) {
                    DB::table('student_competencies')->insert(['student_id' => $studentId, 'competency_id' => $this->competency($skill, $program->id), 'level' => null, ...$ts]);
                }
                foreach (['resume' => '1_Resume.pdf', 'letter' => '2_Application_Letter.pdf', 'institutional' => '3_Institutional_Requirements.pdf'] as $key => $file) {
                    if (! is_file(($plan['folders'][$sid] ?? '').'/'.$file)) {
                        continue; // a student not yet placed may not have sent every file
                    }
                    $submission = DB::table('requirement_submissions')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'program_term_requirement_id' => $requirements[$key], 'program_term_id' => $programTermId,
                        'document_id' => $this->document($uid, $plan['folders'][$sid].'/'.$file, $dir.'requirements/'.$sid.'-'.$file), 'revision' => 1, 'status' => 'approved',
                        'submitted_at' => $approvedAt->subHours(2), ...$ts]);
                    DB::table('requirement_reviews')->insert(['requirement_submission_id' => $submission, 'reviewed_by' => $coordinator->id, 'decision' => 'approved', 'comments' => null,
                        'reviewed_at' => $approvedAt, 'is_synthetic' => true, ...$ts]);
                }
                $count('students_test');
            }
        }

        // Weekly placements (one company per rotation week) with their hours, absences and journal; make-up week in-campus.
        $placementOf = [];
        $logs = function (int $placementId, array $days, int $verifier) use ($ts, $syn) {
            $minutes = 0;
            foreach ($days as $d) {
                if ($d['in'] === null) {
                    DB::table('attendance_absences')->insert(['placement_id' => $placementId, 'absent_on' => $d['date'], 'source_id' => 'BSCRIM-B2-ABS-'.$placementId.'-'.$d['date'], ...$ts, ...$syn]);

                    continue;
                }
                $in = $this->at($d['date'], $d['in']);
                $out = $this->at($d['date'], $d['out']);
                $credited = (int) round($d['hours'] * 60);
                $minutes += $credited;
                DB::table('time_logs')->insert(['placement_id' => $placementId, 'work_date' => $d['date'], 'time_in' => $in, 'time_out' => $out,
                    'break_minutes' => max(0, (int) $in->diffInMinutes($out) - $credited), 'credited_minutes' => $credited, 'hours' => $d['hours'], 'status' => 'verified',
                    'verified_by' => $verifier, 'verified_at' => $out, 'notes' => $d['activity'], ...$ts, ...$syn]);
            }

            return $minutes;
        };
        $journal = function (int $placementId, string $monday, array $report, string $file, string $sid, string $end) use ($ts, $syn, $dir, $userOf) {
            $content = implode("\n", array_map(fn ($d) => CarbonImmutable::parse($d['date'])->format('D, M j').': '.$d['activity'].($d['in'] ? " ({$d['in']} to {$d['out']}, {$d['hours']} h)" : ''), $report['days']))
                .($report['learnings'] ? "\n\nLearnings: ".$report['learnings'] : '').($report['challenges'] ? "\n\nChallenges: ".$report['challenges'] : '');
            DB::table('journal_entries')->insert(['placement_id' => $placementId, 'week_starts_on' => $monday, 'content' => $content,
                'document_id' => $this->document($userOf[$sid], $file, $dir.'reports/'.$sid.'-'.basename($file)), 'status' => 'approved', 'submitted_at' => $this->at($end, '17:00'), ...$ts, ...$syn]);
        };
        foreach ($plan['placements'] as $p) {
            $w = $plan['weeks'][$p['Placement ID']];
            $code = $p['HTE ID'];
            if ($w['status'] === 'Assigned') {
                // Next week's company: a student can hold only one open placement, so the coordinator adds it when this week ends.
                $count('assigned_weeks_left_for_coordinator');

                continue;
            }
            if ($w['status'] === 'Ongoing') {
                $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$p['Student ID']], 'host_establishment_id' => $host[$code], 'opportunity_id' => $opportunity[$code],
                    'moa_id' => $moa[$code], 'supervisor_id' => $supervisor[$code], 'status' => 'active', 'starts_on' => $w['from'], 'ends_on' => $w['to'],
                    'source_id' => $p['Placement ID'], ...$ts, ...$syn]);
                $count('current_week_placements_test');
                if (isset($this->currentDay[$p['Student ID']])) {
                    // Counted in the sheet's hours "as of" date: the first day of this week, waiting for the supervisor to verify.
                    $in = $this->at($w['from'], '08:00');
                    DB::table('time_logs')->insert(['placement_id' => $id, 'work_date' => $w['from'], 'time_in' => $in, 'time_out' => $in->addHours(7), 'break_minutes' => 60,
                        'credited_minutes' => 360, 'hours' => 6, 'status' => 'pending', 'notes' => 'Week '.$w['week'].', day 1 at '.$plan['htes'][$code]['HTE Name'].'.', ...$ts, ...$syn]);
                    $count('current_week_time_logs_pending');
                }

                continue;
            }
            $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$p['Student ID']], 'host_establishment_id' => $host[$code], 'opportunity_id' => $opportunity[$code],
                'moa_id' => $moa[$code] ?? null, 'supervisor_id' => $supervisor[$code], 'status' => 'completed', 'starts_on' => $w['from'], 'ends_on' => $w['to'],
                'completed_at' => $this->at($w['to'], '17:00'), 'completed_by' => $coordinator->id, 'source_id' => $p['Placement ID'], ...$ts, ...$syn]);
            $minutes = $logs($id, $w['report']['days'], $supervisor[$code]);
            DB::table('placements')->where('id', $id)->update(['certified_minutes' => $minutes, 'hours_certified_at' => $this->at($w['to'], '17:00'), 'hours_certified_by' => $coordinator->id]);
            $journal($id, $w['from'], $w['report'], $w['file'], $p['Student ID'], $w['to']);
            $placementOf[$p['Student ID'].'|'.$p['Rotation Week']] = $id;
            $placementOf[$p['Student ID'].'|'.$code.'|'.$p['Rotation Week']] = $id;
            $count('weekly_placements_test');
        }
        foreach ($plan['makeup'] as $sid => $m) {
            $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'host_establishment_id' => $host['HTE-CR-009'], 'opportunity_id' => $opportunity['HTE-CR-009'],
                'moa_id' => $moa['HTE-CR-009'], 'supervisor_id' => $supervisor['HTE-CR-009'], 'status' => 'completed', 'starts_on' => $m['from'], 'ends_on' => $m['to'],
                'completed_at' => $this->at($m['to'], '17:00'), 'completed_by' => $coordinator->id, 'source_id' => ($this->batch === 2 ? 'MAKEUP-' : 'MAKEUP-B'.$this->batch.'-').$sid, ...$ts, ...$syn]);
            $minutes = $logs($id, $m['report']['days'], $coordinator->id);
            DB::table('placements')->where('id', $id)->update(['certified_minutes' => $minutes, 'hours_certified_at' => $this->at($m['to'], '17:00'), 'hours_certified_by' => $coordinator->id]);
            $journal($id, CarbonImmutable::parse($m['from'])->startOfWeek()->toDateString(), $m['report'], $m['file'], $sid, $m['to']);
            $placementOf[$sid.'|Make-up'] = $id;
            $count('make_up_placements_test');
        }

        // Weekly monitoring records.
        foreach ($plan['monitoring'] as $m) {
            DB::table('monitoring_records')->insert(['source_id' => $m['Monitoring Record ID'], 'placement_id' => $placementOf[$m['Student ID'].'|'.$m['Rotation Week']],
                'monitoring_date' => $this->day($m['Monitoring Date']), 'hours_rendered' => $m['Completed / Accumulated Hours'], 'days_absent' => (int) $m['Absences This Week'],
                'attendance_status' => $this->short($m['Attendance / Participation']), 'weekly_logs_submitted' => 1, 'accomplishment_report' => $m['Weekly / Periodic Reports'],
                'monitoring_visit' => str_contains(strtolower($m['Monitoring Method']), 'visit'), 'issues_concerns' => $m['Monitoring Remarks / Concerns'] ?: null,
                'monitoring_status' => $m['Completion Status'], 'approved_by' => $coordinator->id, ...$ts, ...$syn]);
            $count('monitoring_records_test');
        }

        // Supervisor evaluations on the official form F-13050-010, one per rotation week.
        $form = DB::table('evaluation_rubrics')->where('code', 'F-13050-010')->orderByDesc('version')->first();
        $criteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $form->id)->orderBy('sort_order')->get(['id', 'name']);
        $columns = ['Career-Specific' => 'Career-Specific Avg (7 items)', 'Professionalism' => 'Professionalism', 'Job Maturity' => 'Job Maturity', 'Communication Skills' => 'Communication Skills',
            'Productivity' => 'Productivity', 'Leadership' => 'Leadership', 'Critical Thinking' => 'Critical Thinking Skills', 'Excellence' => 'Excellence', 'Innovation' => 'Innovation',
            'Teamwork' => 'Teamwork', 'Honesty' => 'Honesty & Integrity'];
        $remarks = collect($S['Evaluation Records'])->keyBy('Evaluation ID');
        foreach ($S['Practicum Evaluation Scores'] as $e) {
            $pid = $placementOf[$e['Student ID'].'|'.$e['HTE ID'].'|'.$e['Rotation Week']];
            $r = $remarks[$e['Evaluation ID']];
            $at = $this->at($this->day($r['Evaluation Date / Period']), '17:00');
            $minutes = (int) DB::table('placements')->where('id', $pid)->value('certified_minutes');
            $evaluationId = DB::table('evaluations')->insertGetId(['placement_id' => $pid, 'evaluation_rubric_id' => $form->id, 'evaluator_id' => $supervisor[$e['HTE ID']], 'period' => 'Final',
                'status' => 'submitted', 'comments' => $r['Performance Remarks'].' Overall: '.$e['Overall Result'].' ('.$e['Overall Avg'].').',
                'form_details' => json_encode(['course' => 'Criminology Practicum', 'department' => DB::table('opportunities')->where('id', $opportunity[$e['HTE ID']])->value('title')]),
                'submitted_at' => $at, 'source_id' => $e['Evaluation ID'], 'created_at' => $at, 'updated_at' => $at, ...$syn]);
            foreach ($criteria as $c) {
                $key = collect($columns)->keys()->first(fn ($k) => str_contains($c->name, $k) || ($k === 'Teamwork' && str_contains($c->name, 'Gana')));
                DB::table('evaluation_scores')->insert(['evaluation_id' => $evaluationId, 'evaluation_criterion_id' => $c->id, 'evaluation_rubric_id' => $form->id, 'score' => (float) $e[$columns[$key]],
                    'comments' => $key === 'Career-Specific' ? 'Average of 7 career-specific tasks. Hours this week: '.round($minutes / 60, 2) : null, 'created_at' => $at, 'updated_at' => $at]);
            }
            $count('supervisor_evaluations_test');
        }

        // HTE evaluations (F-13050-026): by each student per rotation week, and by the coordinator per company.
        $hteForm = DB::table('evaluation_rubrics')->where('code', 'F-13050-026')->orderByDesc('version')->first();
        $hteCriteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $hteForm->id)->orderBy('sort_order')->get(['id', 'name']);
        $byName = $plan['students']->mapWithKeys(fn ($s, $sid) => [$s['Student Name'] => (string) $sid]);
        $weekEnd = collect($plan['weeks'])->mapWithKeys(fn ($w) => ['Week '.$w['week'] => $w['to']]);
        foreach ($S['HTE Evaluation Scores'] as $e) {
            $student = $e['Evaluator Role'] === 'Student-Trainee';
            $pid = $student ? $placementOf[$byName[$e['Evaluator']].'|'.$e['HTE ID'].'|'.$e['Rotation Week']]
                : DB::table('placements')->where('host_establishment_id', $host[$e['HTE ID']])->where('source_id', 'like', 'PL-CR'.$this->batch.'-%')->orderBy('starts_on')->orderBy('id')->value('id');
            $at = $this->at($student ? $weekEnd[$e['Rotation Week']] : $lastDay, '17:00');
            $evaluationId = DB::table('evaluations')->insertGetId(['placement_id' => $pid, 'evaluation_rubric_id' => $hteForm->id, 'evaluator_id' => $student ? $userOf[$byName[$e['Evaluator']]] : $coordinator->id,
                'period' => $student ? 'HTE evaluation' : 'HTE evaluation (coordinator)', 'status' => 'submitted',
                'comments' => $e['Interpretation'].' (overall mean '.$e['Overall Mean'].'). Test data: one mean per section, given to each item of that section.',
                'form_details' => json_encode(['subject' => 'Criminology Practicum', 'company_department' => DB::table('opportunities')->where('id', $opportunity[$e['HTE ID']])->value('title')]),
                'submitted_at' => $at, 'source_id' => $e['HTE Evaluation ID'], 'created_at' => $at, 'updated_at' => $at, ...$syn]);
            foreach ($hteCriteria as $c) {
                $score = str_starts_with($c->name, 'The Supervisor') ? $e['Supervisor Mean'] : (str_starts_with($c->name, 'Facilities') ? $e['Facilities Mean'] : $e['Company Mean']);
                DB::table('evaluation_scores')->insert(['evaluation_id' => $evaluationId, 'evaluation_criterion_id' => $c->id, 'evaluation_rubric_id' => $hteForm->id, 'score' => (float) $score, 'created_at' => $at, 'updated_at' => $at]);
            }
            $count($student ? 'hte_evaluations_by_students_test' : 'hte_evaluations_by_coordinator_test');
        }

        // Endorsement letters: one per company, covering every student who rotated there.
        foreach (collect($S['Endorsement Letters'])->groupBy('HTE ID') as $code => $rows) {
            $letter = DB::table('endorsements')->insertGetId(['host_establishment_id' => $host[$code], 'program_id' => $program->id, 'academic_term_id' => $term->id,
                'document_id' => $this->document($coordinator->id, $plan['letters'][$code], $dir.'endorsements/'.$code.'-endorsement-letter.pdf'),
                'received_by' => $plan['htes'][$code]['Addressed To (Head of Office)'], 'received_on' => $rows->map(fn ($r) => $this->day($r['Letter Date']))->min(),
                'uploaded_by' => $coordinator->id, 'dean_status' => 'approved', ...$ts]);
            foreach ($rows->pluck('Student ID')->unique() as $sid) {
                DB::table('endorsement_student')->insert(['endorsement_id' => $letter, 'student_enrollment_id' => $enrollment[$sid]]);
            }
            $count('endorsement_letters');
        }

        Audit::record($coordinator, 'synthetic.bscrim_batch_imported', $coordinator, ['batch' => $this->batch, 'program_term_id' => $programTermId, 'written' => $this->report['written'] ?? []], $program->id);
    }

    /** Fits the 40-character monitoring columns; only the make-up wording is long. */
    private function short(string $value): string
    {
        return str_replace(' at the in-campus unit', ', in-campus', $value);
    }
}
