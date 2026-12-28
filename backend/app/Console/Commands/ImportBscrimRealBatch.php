<?php

namespace App\Console\Commands;

use App\Enums\AccountStatus;
use App\Models\Moa;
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
 * Imports one REAL BS Criminology batch from the coordinator's "BSCRIM DATA" folder (--batch=1, 2 or 3).
 * Everything written is real (is_synthetic = 0) and never touches test records:
 * - Batch 1 -> real term SY2025-2026-1ST, batch 2 -> real term AY2025-2026-2, batch 3 -> current real term TERM-7495cg.
 * - Reuses the real companies (HTE-CR-001..009), their real MOAs (the in-campus site has none), the real BSCRIM
 *   program term of that semester (batch 2 gets one, with batch 3's requirement list) and real opportunities.
 * - Students already in the system (matched by student number) are reused; only empty fields (sex, clearances) are filled.
 *   New students and the supervisors listed in the workbook get an active account with the password given in
 *   --password, which they must change at first sign-in.
 * - Hours and journals come from the students' weekly accomplishment report PDFs and must match the monitoring sheet.
 * Everything is checked first; any problem stops the import before a row is written. Dry run unless --apply.
 * It refuses to run twice for the same batch.
 */
class ImportBscrimRealBatch extends Command
{
    protected $signature = 'internmatch:import-bscrim-real
        {--dir= : The "BSCRIM DATA" folder (holds the batch folders)}
        {--batch= : 1, 2 or 3}
        {--coordinator= : User id of the real BSCRIM practicum coordinator}
        {--password= : Password for new accounts (they must change it at first sign-in)}
        {--apply : Write the records (otherwise a dry run)}';

    protected $description = 'Import a real BSCRIM batch from the coordinator folder; dry run unless --apply';

    private const TZ = 'Asia/Manila';

    private const BATCHES = [
        1 => ['folder' => 'BSCRIM_Batch1_AY2025-2026_First_Semester', 'book' => 'BSCRIM_Real_Data_Batch1_AY2025-2026_1st_Sem_COMPLETE.xlsx', 'year' => 2025,
            'students' => 'real-Students', 'hours' => 'Accumulated Hours (final)', 'term' => 'SY2025-2026-1ST'],
        2 => ['folder' => 'BSCRIM_Batch2_AY2025-2026_Second_Semester', 'book' => 'BSCRIM_Real_Data_Batch2_AY2025-2026_2nd_Sem_COMPLETE.xlsx', 'year' => 2026,
            'students' => 'Students', 'hours' => 'Accumulated Hours (final)', 'term' => 'AY2025-2026-2'],
        3 => ['folder' => 'BSCRIM_Batch3_AY2026-2027_First_Semester', 'book' => 'BSCRIM_Real_Data_Batch3_AY2026-2027_1st_Sem_COMPLETE.xlsx', 'year' => 2026,
            'students' => 'Students', 'hours' => 'Accumulated Hours (as of Dec 8, 2026)', 'term' => 'TERM-7495cg'],
    ];

    /** Student folder file => requirement type id (only types the BSCRIM program term asks for). */
    private const FILES = [
        '1_Resume.pdf' => 23, '2_Application_Letter.pdf' => 24, '3_Institutional_Requirements.pdf' => 25, '9_Medical_Certificate.pdf' => 41,
        '12_Neuro_Psychological_Exam.pdf' => 42, '13_Drug_Test.pdf' => 43, '17_Parent_Guardian_Consent_and_Waiver.pdf' => 44, '14_Student_Accident_Insurance.pdf' => 45,
    ];

    private int $batch = 0;

    private array $cfg = [];

    private array $errors = [];

    private array $report = [];

    /** Batch 3: students who worked Monday of the current week (in the hours "as of" date, no weekly report yet). */
    private array $currentDay = [];

    /** Student number => existing real student row (id, user_id). */
    private array $known = [];

    /** Student number => the e-mail the workbook gives, which belongs to another account (left blank). */
    private array $noEmail = [];

    /** "student|Week N" => supervisor sheet name, from the Daily Time Logs "Certified By" column. */
    private array $certifier = [];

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
        if (! is_file($book) || ! $coordinator || $coordinator->role->value !== 'coordinator' || $coordinator->is_synthetic || ! $program || ! $term) {
            $this->error('Give --dir (the BSCRIM DATA folder) and --coordinator (the real BSCRIM coordinator). Program BSCRIM and term '.$this->cfg['term'].' must exist.');

            return self::FAILURE;
        }
        if (DB::table('placements')->where('is_synthetic', false)->where('source_id', 'like', 'PL-CR'.$this->batch.'-%')->exists()) {
            $this->error('Batch '.$this->batch.' is already imported as real data; nothing was imported again.');

            return self::FAILURE;
        }
        $sheets = $this->workbook($book);
        $plan = $this->check($sheets, $batch, $program, $term);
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
        // Weekly reports separate the columns with tabs, make-up reports with spaces.
        $start = preg_match('/Date[\t ]+Activities/', $text, $found, PREG_OFFSET_CAPTURE) ? $found[0][1] : false;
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
            if ($current !== null && preg_match('/(\d{1,2}:\d{2} [AP]M|—)[\t ](\d{1,2}:\d{2} [AP]M|—)[\t ]([\d.]+)\s*$/u', $current['activity'], $t)) {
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

    /** The supervisor's name as the workbook gives it, without the file's own "(test account)" note. */
    private function supervisorName(string $name): string
    {
        return trim(str_ireplace('(test account)', '', $name));
    }

    /** Validates every sheet and every weekly report; returns what write() needs. */
    private function check(array $S, string $batch, object $program, object $term): array
    {
        foreach (['Students Records', 'HTE Records', 'HTE Opportunities', 'Placement Records', 'Monitoring Records', 'Evaluation Records', 'Practicum Evaluation Scores',
            'HTE Evaluation Scores', 'Endorsement Letters', 'HTE Supervisors', 'Daily Time Logs'] as $sheet) {
            isset($S[$sheet]) || $this->errors[] = "sheet {$sheet} is missing";
        }
        if ($this->errors) {
            return [];
        }
        $students = collect($S['Students Records'])->keyBy('Student ID');
        $htes = collect($S['HTE Records'])->keyBy('HTE ID');
        $opportunities = collect($S['HTE Opportunities'])->keyBy('HTE ID');
        $placements = collect($S['Placement Records']);
        $monitoring = collect($S['Monitoring Records']);
        $supervisors = collect($S['HTE Supervisors'])->keyBy('Supervisor ID');
        $newAccounts = 0;
        foreach ($monitoring as $m) {
            foreach (['Attendance / Participation', 'Weekly / Periodic Reports', 'Completion Status'] as $f) {
                mb_strlen($this->short((string) $m[$f])) <= 40 || $this->errors[] = "{$m['Monitoring Record ID']}: {$f} is over 40 characters: {$m[$f]}";
            }
            DB::table('monitoring_records')->where('source_id', $this->sid($m['Monitoring Record ID']))->exists() && $this->errors[] = "{$m['Monitoring Record ID']}: already imported";
        }

        // Students: reuse a real student with the same number; a new one must not clash with a real account's e-mail.
        foreach ($students as $id => $s) {
            preg_match('/^\d{6}$/', (string) $id) || $this->errors[] = "student {$id}: not a 6-digit student number";
            filter_var($s['emails'], FILTER_VALIDATE_EMAIL) || $this->errors[] = "student {$id}: e-mail";
            $row = DB::table('students')->where('student_number', $id)->where('is_synthetic', false)->first(['id', 'user_id', 'sex']);
            if ($row) {
                $this->known[$id] = $row;
                $enrolled = DB::table('student_enrollments as e')->join('program_terms as p', 'p.id', '=', 'e.program_term_id')->where('e.student_id', $row->id)
                    ->where('e.is_synthetic', false)->get(['p.program_id', 'p.academic_term_id']);
                $enrolled->contains(fn ($e) => $e->program_id != $program->id) && $this->errors[] = "student {$id}: already enrolled in another program";
                $enrolled->contains(fn ($e) => $e->program_id == $program->id && $e->academic_term_id != $term->id) && $this->errors[] = "student {$id}: already in another BSCRIM semester";

                continue;
            }
            $newAccounts++;
            // The workbook sometimes gives a student someone else's e-mail: leave it blank (account pending) rather than guess one.
            if (DB::table('users')->where('email', $s['emails'])->where('is_synthetic', false)->exists() || $students->where('emails', $s['emails'])->count() > 1) {
                $this->noEmail[(string) $id] = $s['emails'];
            }
        }

        // Companies and their real MOAs (the in-campus site has none).
        $host = $moa = [];
        foreach ($htes as $code => $h) {
            $opportunities->has($code) || $this->errors[] = "{$code}: opportunity missing";
            $host[$code] = DB::table('host_establishments')->where('source_id', $code)->where('is_synthetic', false)->value('id');
            $host[$code] || $this->errors[] = "{$code}: the real company record is missing";
            if ($h['MOA Status'] !== 'Not applicable' && $host[$code]) {
                $moa[$code] = DB::table('moas')->where('host_establishment_id', $host[$code])->where('is_synthetic', false)->where('status', 'active')->orderByDesc('id')->value('id');
                $moa[$code] || $this->errors[] = "{$code}: no active real MOA";
            }
        }

        // Supervisors listed in the workbook: reuse a real account with the same e-mail, otherwise a new account.
        foreach ($supervisors as $sid => $s) {
            $htes->has($s['HTE ID']) || $this->errors[] = "{$sid}: unknown company {$s['HTE ID']}";
            filter_var($s['Email'], FILTER_VALIDATE_EMAIL) || $this->errors[] = "{$sid}: e-mail";
            $user = DB::table('users')->where('email', $s['Email'])->where('is_synthetic', false)->first(['role']);
            $user ? ($user->role === 'supervisor' || $this->errors[] = "{$sid}: e-mail belongs to a real {$user->role} account") : $newAccounts++;
        }
        $byName = $supervisors->mapWithKeys(fn ($s, $id) => [$s['Supervisor Name'] => $id]);
        foreach ($S['Daily Time Logs'] as $l) {
            $key = $l['Student ID'].'|'.$l['Rotation Week'];
            $name = $l['Certified By'];
            if ($name === '' || ! $byName->has($name)) {
                $name === '' || $this->errors[] = "{$l['Log ID']}: certified by an unknown supervisor {$name}";

                continue;
            }
            isset($this->certifier[$key]) && $this->certifier[$key] !== $name && $this->errors[] = "{$key}: two different supervisors certified this week";
            $this->certifier[$key] = $name;
        }
        if ($newAccounts && mb_strlen((string) $this->option('password')) < 8) {
            $this->errors[] = "{$newAccounts} new accounts need --password (at least 8 characters)";
        }

        $folders = [];
        foreach (glob($batch.'/01_Requirements/'.$this->cfg['students'].'/*/*', GLOB_ONLYDIR) as $dir) {
            $folders[substr(basename($dir), 0, 6)] = $dir;
        }
        $parser = new Parser;
        $weeks = [];
        $totals = [];
        $absent = 0;
        $noSupervisor = [];
        foreach ($placements as $p) {
            $sid = $p['Student ID'];
            $students->has($sid) && $htes->has($p['HTE ID']) || $this->errors[] = "{$p['Placement ID']}: unknown student or company";
            [$from, $to] = array_map(fn ($d) => $this->day(trim($d)), explode(' - ', $p['Week Dates']));
            $n = (int) preg_replace('/\D/', '', $p['Rotation Week']);
            $supervisor = $this->supervisorFor($supervisors, $sid, $p['Rotation Week'], $p['HTE ID']);
            if ($p['Placement Status'] !== 'Assigned' && ! $supervisor) {
                $noSupervisor[] = $p['Placement ID'];
            }
            if ($p['Placement Status'] !== 'Completed') {
                in_array($p['Placement Status'], ['Ongoing', 'Assigned'], true) || $this->errors[] = "{$p['Placement ID']}: unknown status {$p['Placement Status']}";
                $weeks[$p['Placement ID']] = ['from' => $from, 'to' => $to, 'week' => $n, 'file' => null, 'report' => null, 'status' => $p['Placement Status'], 'supervisor' => $supervisor];

                continue;
            }
            $file = ($folders[$sid] ?? '').sprintf('/5_Weekly_Accomplishment_Reports/Week_%02d.pdf', $n);
            if (! is_file($file)) {
                $this->errors[] = "{$sid} week {$n}: weekly report PDF missing";

                continue;
            }
            $report = $this->report($parser, $file, $this->cfg['year']);
            $hours = array_sum(array_column($report['days'], 'hours'));
            array_filter($report['days'], fn ($d) => $d['date'] < $from || $d['date'] > $to) && $this->errors[] = "{$sid} week {$n}: a day in the report is outside {$from} to {$to}";
            $mon = $monitoring->first(fn ($m) => $m['Student ID'] === $sid && $m['Rotation Week'] === $p['Rotation Week']);
            $prev = $n === 1 ? 0.0 : (float) ($monitoring->first(fn ($m) => $m['Student ID'] === $sid && $m['Rotation Week'] === 'Week '.($n - 1))['Completed / Accumulated Hours'] ?? 0);
            $mon && abs(((float) $mon['Completed / Accumulated Hours'] - $prev) - $hours) < 0.01 || $this->errors[] = "{$sid} week {$n}: report hours {$hours} do not match the monitoring record";
            $absent += count(array_filter($report['days'], fn ($d) => $d['in'] === null));
            $totals[$sid] = ($totals[$sid] ?? 0) + $hours;
            $weeks[$p['Placement ID']] = ['from' => $from, 'to' => $to, 'week' => $n, 'file' => $file, 'report' => $report, 'status' => 'Completed', 'supervisor' => $supervisor];
        }
        $noSupervisor && $this->errors[] = count($noSupervisor).' placements have no supervisor in the Daily Time Logs or HTE Supervisors sheet (first: '.$noSupervisor[0].')';
        $makeup = [];
        foreach ($monitoring->where('Rotation Week', 'Make-up') as $m) {
            $sid = $m['Student ID'];
            $file = ($folders[$sid] ?? '').'/5_Weekly_Accomplishment_Reports/Make-up_Duty.pdf';
            if (! is_file($file)) {
                $this->errors[] = "{$sid}: make-up report PDF missing";

                continue;
            }
            $report = $this->report($parser, $file, $this->cfg['year']);
            if (! $report['days']) {
                $this->errors[] = "{$sid}: no days found in the make-up report";

                continue;
            }
            $totals[$sid] = ($totals[$sid] ?? 0) + array_sum(array_column($report['days'], 'hours'));
            $makeup[$sid] = ['file' => $file, 'report' => $report, 'monitoring' => $m, 'from' => min(array_column($report['days'], 'date')), 'to' => max(array_column($report['days'], 'date')),
                'supervisor' => $this->supervisorFor($supervisors, $sid, 'Make-up', 'HTE-CR-009')];
            $makeup[$sid]['supervisor'] || $this->errors[] = "{$sid}: no supervisor for the make-up duty";
        }
        $files = 0;
        foreach ($students as $sid => $s) {
            $gap = (float) $s[$this->cfg['hours']] - ($totals[$sid] ?? 0);
            if ($this->batch === 3 && abs($gap - 6) < 0.01) {
                $this->currentDay[$sid] = true; // Monday of the current week, before its weekly report
            } else {
                abs($gap) < 0.01 || $this->errors[] = "{$sid}: reports add up to ".($totals[$sid] ?? 0).', the student sheet says '.$s[$this->cfg['hours']];
            }
            $files += count(array_filter(array_keys(self::FILES), fn ($f) => is_file(($folders[$sid] ?? '').'/'.$f)));
            if ($s['Internship Status'] !== 'Not Yet Placed') {
                foreach (['1_Resume.pdf', '2_Application_Letter.pdf', '3_Institutional_Requirements.pdf'] as $f) {
                    is_file(($folders[$sid] ?? '').'/'.$f) || $this->errors[] = "{$sid}: {$f} missing";
                }
            }
        }
        $letters = [];
        foreach (collect($S['Endorsement Letters'])->pluck('HTE ID')->unique() as $code) {
            $letters[$code] = glob($batch.'/01_Requirements/Endorsement_Letters_per_HTE/'.$code.'_*.pdf')[0] ?? null;
            $letters[$code] || $this->errors[] = "{$code}: endorsement letter PDF not found";
        }
        $existingTerm = DB::table('program_terms')->where('program_id', $program->id)->where('academic_term_id', $term->id)->where('is_synthetic', false)->first();
        $this->report['source'] = ['batch' => $this->batch, 'term' => $term->code.' ('.$term->name.')',
            'program_term' => $existingTerm ? 'reuse real program term '.$existingTerm->id : 'new real program term (requirements copied from the current BSCRIM term)',
            'students' => $students->count(), 'students_already_real' => array_keys($this->known), 'students_new' => $students->count() - count($this->known),
            'emails_left_blank_used_by_another_account' => $this->noEmail,
            'supervisors_in_sheet' => $supervisors->count(), 'weekly_placements' => $placements->count(), 'make_up_placements' => count($makeup),
            'weeks_by_status' => array_count_values(array_column($weeks, 'status')),
            'days_worked' => array_sum(array_map(fn ($w) => count(array_filter($w['report']['days'] ?? [], fn ($d) => $d['in'] !== null)), $weeks))
                + array_sum(array_map(fn ($m) => count($m['report']['days']), $makeup)), 'absent_days' => $absent,
            'hours_per_student' => array_count_values(array_map('strval', $totals)), 'monitoring_records' => $monitoring->count(),
            'supervisor_evaluations' => count($S['Practicum Evaluation Scores']), 'hte_evaluations' => count($S['HTE Evaluation Scores']),
            'endorsement_letters' => count($letters), 'requirement_files_found' => $files, 'current_week_first_day_logged' => count($this->currentDay),
            'not_imported' => ['Event Attendance (events are not on the BSCRIM requirement list)', 'Coordinator labels', 'HTE acceptance letters', 'Coordinator HTE evaluation PDFs',
                'Other student files (DTR, certificates, final report, evaluation PDFs) with no matching requirement']];

        return compact('students', 'htes', 'opportunities', 'placements', 'monitoring', 'supervisors', 'folders', 'weeks', 'makeup', 'letters', 'host', 'moa', 'existingTerm');
    }

    /** The sheet supervisor (id) who certified that student's week; else the company's only supervisor. */
    private function supervisorFor($supervisors, string $sid, string $week, string $code): ?string
    {
        $name = $this->certifier[$sid.'|'.$week] ?? null;
        if ($name !== null) {
            return $supervisors->search(fn ($s) => $s['Supervisor Name'] === $name) ?: null;
        }
        $own = $supervisors->where('HTE ID', $code);

        return $own->count() === 1 ? $own->keys()->first() : null;
    }

    /** Real source id for a row of this batch's workbook (the same ids exist in the test workbooks). */
    private function sid(string $id): string
    {
        return 'R'.$this->batch.'-'.$id;
    }

    private function document(int $uploader, string $source, string $path): int
    {
        $bytes = file_get_contents($source);
        Storage::disk('local')->put($path, $bytes);

        return DB::table('documents')->insertGetId(['uploaded_by' => $uploader, 'disk' => 'local', 'path' => $path, 'original_name' => basename($source),
            'mime_type' => 'application/pdf', 'size_bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'is_synthetic' => false, 'created_at' => now(), 'updated_at' => now()]);
    }

    private function at(string $date, string $time): CarbonImmutable
    {
        return CarbonImmutable::parse($date.' '.$time, self::TZ)->utc();
    }

    /** A real competency with this name (created if only a test one exists), on the BSCRIM list. */
    private function competency(string $name, int $programId): int
    {
        $name = trim($name);
        $id = DB::table('competencies')->where('is_synthetic', false)->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])->value('id')
            ?? DB::table('competencies')->insertGetId(['code' => 'CR-'.Str::upper(Str::slug($name)).'-'.Str::lower(Str::random(4)), 'name' => Str::ucfirst($name), 'description' => null,
                'is_active' => true, 'is_synthetic' => false, 'source_id' => 'BSCRIM-REAL', 'created_at' => now(), 'updated_at' => now()]);
        if (! DB::table('program_competencies')->where('program_id', $programId)->where('competency_id', $id)->exists()) {
            DB::table('program_competencies')->insert(['program_id' => $programId, 'competency_id' => $id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $id;
    }

    private function write(array $S, array $plan, object $program, object $term, User $coordinator): void
    {
        $now = now();
        $ts = ['created_at' => $now, 'updated_at' => $now];
        $real = ['is_synthetic' => false];
        $dir = 'bscrim-real-b'.$this->batch.'/';
        $count = function (string $key, int $by = 1) {
            $this->report['written'][$key] = ($this->report['written'][$key] ?? 0) + $by;
        };
        $password = (string) $this->option('password');
        $hash = $password !== '' ? Hash::make($password) : null;
        $host = $plan['host'];
        $moa = $plan['moa'];
        $allWeeks = collect($plan['weeks']);
        $firstDay = $allWeeks->min('from');
        $lastDay = $allWeeks->max('to');
        $enrolledOn = $term->starts_on;

        // Program term of this semester: reuse the real one, or add it with the current BSCRIM requirement list.
        if ($plan['existingTerm']) {
            $programTermId = $plan['existingTerm']->id;
        } else {
            $template = DB::table('program_terms')->where('program_id', $program->id)->where('source_id', 'BSCRIM-B3')->where('is_synthetic', false)->first();
            $features = json_decode((string) $template->program_features, true) ?: [];
            $programTermId = DB::table('program_terms')->insertGetId(['program_id' => $program->id, 'academic_term_id' => $term->id, 'required_minutes' => $template->required_minutes,
                'program_features' => json_encode(['clearances' => $features['clearances'] ?? ['medical', 'neuro', 'fitness', 'drug'], 'rotation_areas' => [], 'report_every_weeks' => 1]),
                'source_id' => 'BSCRIM-REAL-B'.$this->batch, ...$ts, ...$real]);
            foreach (DB::table('program_term_requirements')->where('program_term_id', $template->id)->get() as $r) {
                DB::table('program_term_requirements')->insert(['program_term_id' => $programTermId, 'requirement_type_id' => $r->requirement_type_id, 'is_required' => $r->is_required,
                    'required_before_deployment' => $r->required_before_deployment, ...$ts]);
            }
            $count('program_term_created');
        }
        $requirement = DB::table('program_term_requirements')->where('program_term_id', $programTermId)->pluck('id', 'requirement_type_id');

        // Supervisors from the workbook: real accounts, linked to their company.
        $supervisorUser = [];
        foreach ($plan['supervisors'] as $id => $s) {
            $uid = DB::table('users')->where('email', $s['Email'])->where('is_synthetic', false)->value('id');
            if (! $uid) {
                $uid = DB::table('users')->insertGetId(['name' => $this->supervisorName($s['Supervisor Name']), 'email' => $s['Email'], 'role' => 'supervisor', 'status' => AccountStatus::Active->value,
                    'email_verified_at' => $now, 'password' => $hash, 'must_change_password' => true, 'source_id' => $id, ...$ts, ...$real]);
                $count('supervisor_accounts_created');
            }
            if (! DB::table('host_establishment_user')->where('host_establishment_id', $host[$s['HTE ID']])->where('user_id', $uid)->exists()) {
                DB::table('host_establishment_user')->insert(['host_establishment_id' => $host[$s['HTE ID']], 'user_id' => $uid, ...$ts]);
            }
            $supervisorUser[$id] = $uid;
        }

        // Capacity and opportunities: reuse what this semester already has, otherwise add them from the workbook.
        $opportunity = [];
        foreach ($plan['htes'] as $code => $h) {
            if (! DB::table('host_program_capacity')->where('host_establishment_id', $host[$code])->where('program_id', $program->id)->where('academic_term_id', $term->id)->exists()) {
                DB::table('host_program_capacity')->insert(['host_establishment_id' => $host[$code], 'program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => (int) $h['Internship Capacity'], ...$ts]);
                $count('capacity_rows');
            }
            $opportunity[$code] = DB::table('opportunities as o')->join('opportunity_program as op', 'op.opportunity_id', '=', 'o.id')->where('op.program_id', $program->id)
                ->where('o.host_establishment_id', $host[$code])->where('o.academic_term_id', $term->id)->where('o.is_synthetic', false)->orderBy('o.id')->value('o.id');
            if ($opportunity[$code]) {
                continue;
            }
            $o = $plan['opportunities'][$code];
            $opportunity[$code] = DB::table('opportunities')->insertGetId(['host_establishment_id' => $host[$code], 'academic_term_id' => $term->id, 'title' => $o['Internship Opportunity / Training Area'],
                'description' => $o['Internship Opportunity / Training Area'].' at '.$h['HTE Name'].'. '.$o['Required Hours / Duration'].'.', 'tasks' => $o['Internship Duties / Tasks'],
                'qualifications' => $o['Required Qualifications'].'. Other requirements: '.$o['Other Requirements'].'.', 'min_year_level' => 4, 'requires_cleared_requirements' => true,
                'capacity' => (int) $o['Available Slots'], 'status' => $term->ends_on < $now->toDateString() ? 'closed' : 'published', 'starts_on' => $firstDay, 'ends_on' => $lastDay,
                'source_id' => $this->sid($o['Opportunity ID']), ...$ts, ...$real]);
            DB::table('opportunity_program')->insert(['opportunity_id' => $opportunity[$code], 'program_id' => $program->id, 'capacity' => (int) $o['Available Slots'], ...$ts]);
            foreach (array_unique(array_filter(array_map('trim', explode(';', $o['Required Skills / Competencies'])))) as $skill) {
                DB::table('opportunity_competency')->insert(['opportunity_id' => $opportunity[$code], 'competency_id' => $this->competency($skill, $program->id), 'is_required' => true, ...$ts]);
            }
            $count('opportunities_created');
        }

        // Students: reuse real ones (fill only empty fields), create the rest; enrollment; requirement files.
        $enrollment = $userOf = [];
        $approvedAt = $this->at($enrolledOn, '10:00');
        $check = fn (string $status) => $status === 'pending' ? ['status' => 'pending'] : ['status' => 'cleared', 'by' => $coordinator->name, 'at' => $this->at($enrolledOn, '08:00')->toIso8601String()];
        foreach ($plan['students'] as $sid => $s) {
            $sid = (string) $sid;
            $eligible = ($s['Internship Eligibility'] ?? 'Eligible') === 'Eligible';
            $state = fn (?string $value) => $value === null || $value === 'Submitted' ? 'cleared' : 'pending';
            $sex = in_array(strtolower(trim((string) $s['Sex'])), ['male', 'female'], true) ? strtolower(trim((string) $s['Sex'])) : null;
            $clearances = json_encode(['medical' => $check($state($s['Medical Certificate (with laboratory exams)'] ?? null)), 'neuro' => $check($state($s['Neuro-Psychological Exam'] ?? null)),
                'fitness' => $check($eligible ? 'cleared' : 'pending'), 'drug' => $check($state($s['Drug Test'] ?? null))]);
            if ($known = $this->known[$sid] ?? null) {
                $studentId = $known->id;
                $uid = $userOf[$sid] = $known->user_id;
                if ($known->sex === null && $sex !== null) {
                    DB::table('students')->where('id', $studentId)->update(['sex' => $sex, 'updated_at' => $now]);
                    $count('existing_students_sex_filled');
                }
            } else {
                $blank = isset($this->noEmail[$sid]);
                $uid = $userOf[$sid] = DB::table('users')->insertGetId(['name' => $s['Student Name'], 'email' => $blank ? null : $s['emails'], 'role' => 'student',
                    'status' => $blank ? AccountStatus::Pending->value : AccountStatus::Active->value, 'email_verified_at' => $blank ? null : $now, 'password' => $hash, 'must_change_password' => true, 'source_id' => $sid, ...$ts, ...$real]);
                $studentId = DB::table('students')->insertGetId(['user_id' => $uid, 'student_number' => $sid, 'sex' => $sex, 'source_id' => $sid, ...$ts, ...$real]);
                $certificates = array_map(fn ($c) => ['name' => $c, 'issuer' => null, 'year' => null], array_values(array_filter(array_map('trim', explode(';', $s['Certifications / Relevant Training'])))));
                DB::table('user_profiles')->insert(['user_id' => $uid, 'contact_number' => preg_replace('/\D/', '', $s['Contact Number']) ?: null, 'address' => $s['Student Address'] ?: null,
                    'certificates' => $certificates ? json_encode($certificates) : null, ...$ts]);
                foreach (array_unique(array_filter(array_map('trim', explode(';', $s['Skills / Competencies'])))) as $skill) {
                    DB::table('student_competencies')->insert(['student_id' => $studentId, 'competency_id' => $this->competency($skill, $program->id), 'level' => null, ...$ts]);
                }
                $count('student_accounts_created');
            }
            $existing = DB::table('student_enrollments')->where('student_id', $studentId)->where('program_term_id', $programTermId)->first(['id', 'clearances', 'academic_eligibility_confirmed']);
            if ($existing) {
                $enrollment[$sid] = $existing->id;
                $fill = array_filter(['clearances' => $existing->clearances === null ? $clearances : null,
                    'academic_eligibility_confirmed' => $existing->academic_eligibility_confirmed === null ? $eligible : null], fn ($v) => $v !== null);
                if ($existing->academic_eligibility_confirmed === null && $eligible) {
                    $fill += ['eligibility_confirmed_by' => $coordinator->id, 'eligibility_confirmed_at' => $approvedAt];
                }
                $fill && DB::table('student_enrollments')->where('id', $existing->id)->update([...$fill, 'updated_at' => $now]);
                $fill && $count('existing_enrollments_filled');
            } else {
                $enrollment[$sid] = DB::table('student_enrollments')->insertGetId(['student_id' => $studentId, 'program_term_id' => $programTermId, 'year_level' => (int) $s['Year Level'],
                    'required_minutes' => (int) round((float) $s['Required Internship Hours'] * 60), 'status' => 'enrolled', 'enrolled_on' => $enrolledOn, 'academic_eligibility_confirmed' => $eligible,
                    'eligibility_confirmed_by' => $eligible ? $coordinator->id : null, 'eligibility_confirmed_at' => $eligible ? $approvedAt : null,
                    'eligibility_note' => $s['Rotation Group'] ? 'Group '.$s['Rotation Group'] : null, 'clearances' => $clearances, 'source_id' => $sid, ...$ts, ...$real]);
                $count('enrollments_created');
            }
            foreach (self::FILES as $file => $typeId) {
                $path = ($plan['folders'][$sid] ?? '').'/'.$file;
                if (! is_file($path) || ! isset($requirement[$typeId])
                    || DB::table('requirement_submissions')->where('student_enrollment_id', $enrollment[$sid])->where('program_term_requirement_id', $requirement[$typeId])->exists()) {
                    continue; // missing file, not asked for, or the student already sent it
                }
                $submission = DB::table('requirement_submissions')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'program_term_requirement_id' => $requirement[$typeId], 'program_term_id' => $programTermId,
                    'document_id' => $this->document($uid, $path, $dir.'requirements/'.$sid.'-'.$file), 'revision' => 1, 'status' => 'approved', 'submitted_at' => $approvedAt->subHours(2), ...$ts]);
                DB::table('requirement_reviews')->insert(['requirement_submission_id' => $submission, 'reviewed_by' => $coordinator->id, 'decision' => 'approved', 'comments' => null,
                    'reviewed_at' => $approvedAt, 'is_synthetic' => false, ...$ts]);
                $count('requirement_files');
            }
        }

        // The in-campus site needs no MOA, but a placement must point to one: a labelled real record with no file whose dates
        // start with the first imported week and never expire.
        $from = collect([$firstDay, ...array_column($plan['makeup'], 'from')])->min();
        foreach ($plan['htes'] as $code => $h) {
            if (isset($moa[$code])) {
                continue;
            }
            $row = DB::table('moas')->where('host_establishment_id', $host[$code])->where('is_synthetic', false)->where('reference_number', 'IN-CAMPUS-'.$code)->first(['id', 'effective_on', 'expires_on']);
            if ($row) {
                $moa[$code] = $row->id;
                DB::table('moas')->where('id', $row->id)->update(['effective_on' => min($row->effective_on, $from), 'expires_on' => Moa::NO_EXPIRY, 'updated_at' => $now]);

                continue;
            }
            $moa[$code] = DB::table('moas')->insertGetId(['host_establishment_id' => $host[$code], 'reference_number' => 'IN-CAMPUS-'.$code, 'status' => 'active',
                'effective_on' => $from, 'expires_on' => Moa::NO_EXPIRY,
                'notes' => 'In-campus site: no MOA is needed (the BSCRIM workbook says MOA not applicable). This record only lets the imported in-campus placements be saved; it has no expiration.',
                'document_id' => null, 'is_institution_wide' => false, 'source_id' => 'IN-CAMPUS-'.$code, ...$ts, ...$real]);
            DB::table('moa_program')->insert(['moa_id' => $moa[$code], 'program_id' => $program->id, ...$ts]);
            $count('in_campus_moa_record');
        }

        // Weekly placements (one company per rotation week) with hours, absences and journal; make-up duty in-campus.
        $placementOf = [];
        $logs = function (int $placementId, array $days, int $verifier) use ($ts, $real, $count) {
            $minutes = 0;
            foreach ($days as $d) {
                if ($d['in'] === null) {
                    DB::table('attendance_absences')->insert(['placement_id' => $placementId, 'absent_on' => $d['date'], 'source_id' => 'R-ABS-'.$placementId.'-'.$d['date'], ...$ts, ...$real]);
                    $count('absences');

                    continue;
                }
                $in = $this->at($d['date'], $d['in']);
                $out = $this->at($d['date'], $d['out']);
                $credited = (int) round($d['hours'] * 60);
                $minutes += $credited;
                DB::table('time_logs')->insert(['placement_id' => $placementId, 'work_date' => $d['date'], 'time_in' => $in, 'time_out' => $out,
                    'break_minutes' => max(0, (int) $in->diffInMinutes($out) - $credited), 'credited_minutes' => $credited, 'hours' => $d['hours'], 'status' => 'verified',
                    'verified_by' => $verifier, 'verified_at' => $out, 'notes' => $d['activity'], ...$ts, ...$real]);
                $count('time_logs');
            }

            return $minutes;
        };
        $journal = function (int $placementId, string $monday, array $report, string $file, string $sid, string $end) use ($ts, $real, $dir, &$userOf, $count) {
            $content = implode("\n", array_map(fn ($d) => CarbonImmutable::parse($d['date'])->format('D, M j').': '.$d['activity'].($d['in'] ? " ({$d['in']} to {$d['out']}, {$d['hours']} h)" : ''), $report['days']))
                .($report['learnings'] ? "\n\nLearnings: ".$report['learnings'] : '').($report['challenges'] ? "\n\nChallenges: ".$report['challenges'] : '');
            DB::table('journal_entries')->insert(['placement_id' => $placementId, 'week_starts_on' => $monday, 'content' => $content,
                'document_id' => $this->document($userOf[$sid], $file, $dir.'reports/'.$sid.'-'.basename($file)), 'status' => 'approved', 'submitted_at' => $this->at($end, '17:00'), ...$ts, ...$real]);
            $count('journal_entries');
        };
        foreach ($plan['placements'] as $p) {
            $w = $plan['weeks'][$p['Placement ID']];
            $code = $p['HTE ID'];
            $sid = (string) $p['Student ID'];
            if ($w['status'] === 'Assigned') {
                $count('assigned_weeks_left_for_coordinator'); // a student holds one open placement at a time

                continue;
            }
            $supervisor = $supervisorUser[$w['supervisor']];
            if ($w['status'] === 'Ongoing') {
                $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'host_establishment_id' => $host[$code], 'opportunity_id' => $opportunity[$code],
                    'moa_id' => $moa[$code] ?? null, 'supervisor_id' => $supervisor, 'status' => 'active', 'starts_on' => $w['from'], 'ends_on' => $w['to'],
                    'source_id' => $p['Placement ID'], ...$ts, ...$real]);
                $count('current_week_placements');
                if (isset($this->currentDay[$sid])) {
                    // Counted in the sheet's hours "as of" date: the first day of this week, waiting for the supervisor to verify.
                    $in = $this->at($w['from'], '06:00');
                    DB::table('time_logs')->insert(['placement_id' => $id, 'work_date' => $w['from'], 'time_in' => $in, 'time_out' => $in->addHours(6), 'break_minutes' => 0,
                        'credited_minutes' => 360, 'hours' => 6, 'status' => 'pending', 'notes' => 'Week '.$w['week'].', day 1 at '.$plan['htes'][$code]['HTE Name'].'.', ...$ts, ...$real]);
                    $count('current_week_time_logs_pending');
                }

                continue;
            }
            $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'host_establishment_id' => $host[$code], 'opportunity_id' => $opportunity[$code],
                'moa_id' => $moa[$code] ?? null, 'supervisor_id' => $supervisor, 'status' => 'completed', 'starts_on' => $w['from'], 'ends_on' => $w['to'],
                'completed_at' => $this->at($w['to'], '17:00'), 'completed_by' => $coordinator->id, 'source_id' => $p['Placement ID'], ...$ts, ...$real]);
            $minutes = $logs($id, $w['report']['days'], $supervisor);
            DB::table('placements')->where('id', $id)->update(['certified_minutes' => $minutes, 'hours_certified_at' => $this->at($w['to'], '17:00'), 'hours_certified_by' => $coordinator->id]);
            $journal($id, $w['from'], $w['report'], $w['file'], $sid, $w['to']);
            $placementOf[$sid.'|'.$p['Rotation Week']] = $id;
            $placementOf[$sid.'|'.$code.'|'.$p['Rotation Week']] = $id;
            $count('completed_week_placements');
        }
        foreach ($plan['makeup'] as $sid => $m) {
            $sid = (string) $sid;
            $supervisor = $supervisorUser[$m['supervisor']];
            $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'host_establishment_id' => $host['HTE-CR-009'], 'opportunity_id' => $opportunity['HTE-CR-009'],
                'moa_id' => $moa['HTE-CR-009'], 'supervisor_id' => $supervisor, 'status' => 'completed', 'starts_on' => $m['from'], 'ends_on' => $m['to'],
                'completed_at' => $this->at($m['to'], '17:00'), 'completed_by' => $coordinator->id, 'source_id' => 'PL-CR'.$this->batch.'-MAKEUP-'.$sid, ...$ts, ...$real]);
            $minutes = $logs($id, $m['report']['days'], $supervisor);
            DB::table('placements')->where('id', $id)->update(['certified_minutes' => $minutes, 'hours_certified_at' => $this->at($m['to'], '17:00'), 'hours_certified_by' => $coordinator->id]);
            $journal($id, CarbonImmutable::parse($m['from'])->startOfWeek()->toDateString(), $m['report'], $m['file'], $sid, $m['to']);
            $placementOf[$sid.'|Make-up'] = $id;
            $count('make_up_placements');
        }

        // Weekly monitoring records.
        foreach ($plan['monitoring'] as $m) {
            $pid = $placementOf[$m['Student ID'].'|'.$m['Rotation Week']] ?? null;
            if (! $pid) {
                $count('monitoring_records_without_completed_week');

                continue;
            }
            DB::table('monitoring_records')->insert(['source_id' => $this->sid($m['Monitoring Record ID']), 'placement_id' => $pid,
                'monitoring_date' => $this->day($m['Monitoring Date']), 'hours_rendered' => $m['Completed / Accumulated Hours'], 'days_absent' => (int) $m['Absences This Week'],
                'attendance_status' => $this->short($m['Attendance / Participation']), 'weekly_logs_submitted' => 1, 'accomplishment_report' => $m['Weekly / Periodic Reports'],
                'monitoring_visit' => str_contains(strtolower($m['Monitoring Method']), 'visit'), 'issues_concerns' => $m['Monitoring Remarks / Concerns'] ?: null,
                'monitoring_status' => $m['Completion Status'], 'approved_by' => $coordinator->id, ...$ts, ...$real]);
            $count('monitoring_records');
        }

        // Supervisor evaluations on the official form F-13050-010, one per completed rotation week.
        $form = DB::table('evaluation_rubrics')->where('code', 'F-13050-010')->where('is_synthetic', false)->orderByDesc('version')->first();
        $criteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $form->id)->orderBy('sort_order')->get(['id', 'name']);
        $columns = ['Career-Specific' => 'Career-Specific Avg (7 items)', 'Professionalism' => 'Professionalism', 'Job Maturity' => 'Job Maturity', 'Communication Skills' => 'Communication Skills',
            'Productivity' => 'Productivity', 'Leadership' => 'Leadership', 'Critical Thinking' => 'Critical Thinking Skills', 'Excellence' => 'Excellence', 'Innovation' => 'Innovation',
            'Teamwork' => 'Teamwork', 'Honesty' => 'Honesty & Integrity'];
        $remarks = collect($S['Evaluation Records'])->keyBy('Evaluation ID');
        foreach ($S['Practicum Evaluation Scores'] as $e) {
            $pid = $placementOf[$e['Student ID'].'|'.$e['HTE ID'].'|'.$e['Rotation Week']] ?? null;
            if (! $pid) {
                $count('evaluations_without_completed_week');

                continue;
            }
            $r = $remarks[$e['Evaluation ID']];
            $at = $this->at($this->day($r['Evaluation Date / Period']), '17:00');
            $minutes = (int) DB::table('placements')->where('id', $pid)->value('certified_minutes');
            $evaluationId = DB::table('evaluations')->insertGetId(['placement_id' => $pid, 'evaluation_rubric_id' => $form->id,
                'evaluator_id' => DB::table('placements')->where('id', $pid)->value('supervisor_id'), 'period' => 'Final',
                'status' => 'submitted', 'comments' => $r['Performance Remarks'].' Overall: '.$e['Overall Result'].' ('.$e['Overall Avg'].').',
                'form_details' => json_encode(['course' => 'Criminology Practicum', 'department' => DB::table('opportunities')->where('id', $opportunity[$e['HTE ID']])->value('title')]),
                'submitted_at' => $at, 'source_id' => $this->sid($e['Evaluation ID']), 'created_at' => $at, 'updated_at' => $at, ...$real]);
            foreach ($criteria as $c) {
                $key = collect($columns)->keys()->first(fn ($k) => str_contains($c->name, $k) || ($k === 'Teamwork' && str_contains($c->name, 'Gana')));
                DB::table('evaluation_scores')->insert(['evaluation_id' => $evaluationId, 'evaluation_criterion_id' => $c->id, 'evaluation_rubric_id' => $form->id, 'score' => (float) $e[$columns[$key]],
                    'comments' => $key === 'Career-Specific' ? 'Average of 7 career-specific tasks. Hours this week: '.round($minutes / 60, 2) : null, 'created_at' => $at, 'updated_at' => $at]);
            }
            $count('supervisor_evaluations');
        }

        // HTE evaluations (F-13050-026): by each student per rotation week, and by the coordinator per company.
        $hteForm = DB::table('evaluation_rubrics')->where('code', 'F-13050-026')->where('is_synthetic', false)->orderByDesc('version')->first();
        $hteCriteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $hteForm->id)->orderBy('sort_order')->get(['id', 'name']);
        $byName = $plan['students']->mapWithKeys(fn ($s, $sid) => [$s['Student Name'] => (string) $sid]);
        $weekEnd = $allWeeks->mapWithKeys(fn ($w) => ['Week '.$w['week'] => $w['to']]);
        $completedEnd = $allWeeks->where('status', 'Completed')->max('to');
        foreach ($S['HTE Evaluation Scores'] as $e) {
            $student = $e['Evaluator Role'] === 'Student-Trainee';
            $pid = $student ? ($placementOf[($byName[$e['Evaluator']] ?? '').'|'.$e['HTE ID'].'|'.$e['Rotation Week']] ?? null)
                : DB::table('placements')->where('is_synthetic', false)->where('host_establishment_id', $host[$e['HTE ID']])->where('status', 'completed')
                    ->where('source_id', 'like', 'PL-CR'.$this->batch.'-%')->orderBy('starts_on')->orderBy('id')->value('id');
            if (! $pid) {
                $count('hte_evaluations_without_completed_week');

                continue;
            }
            $at = $this->at($student ? $weekEnd[$e['Rotation Week']] : $completedEnd, '17:00');
            $evaluationId = DB::table('evaluations')->insertGetId(['placement_id' => $pid, 'evaluation_rubric_id' => $hteForm->id, 'evaluator_id' => $student ? $userOf[$byName[$e['Evaluator']]] : $coordinator->id,
                'period' => $student ? 'HTE evaluation' : 'HTE evaluation (coordinator)', 'status' => 'submitted',
                'comments' => $e['Interpretation'].' (overall mean '.$e['Overall Mean'].'). One mean per section, given to each item of that section.',
                'form_details' => json_encode(['subject' => 'Criminology Practicum', 'company_department' => DB::table('opportunities')->where('id', $opportunity[$e['HTE ID']])->value('title')]),
                'submitted_at' => $at, 'source_id' => $this->sid($e['HTE Evaluation ID']), 'created_at' => $at, 'updated_at' => $at, ...$real]);
            foreach ($hteCriteria as $c) {
                $score = str_starts_with($c->name, 'The Supervisor') ? $e['Supervisor Mean'] : (str_starts_with($c->name, 'Facilities') ? $e['Facilities Mean'] : $e['Company Mean']);
                DB::table('evaluation_scores')->insert(['evaluation_id' => $evaluationId, 'evaluation_criterion_id' => $c->id, 'evaluation_rubric_id' => $hteForm->id, 'score' => (float) $score, 'created_at' => $at, 'updated_at' => $at]);
            }
            $count($student ? 'hte_evaluations_by_students' : 'hte_evaluations_by_coordinator');
        }

        // Endorsement letters: one per company for the semester; an existing real letter gets the missing students.
        foreach (collect($S['Endorsement Letters'])->groupBy('HTE ID') as $code => $rows) {
            $letter = DB::table('endorsements')->where('host_establishment_id', $host[$code])->where('program_id', $program->id)->where('academic_term_id', $term->id)
                ->whereIn('uploaded_by', DB::table('users')->where('is_synthetic', false)->select('id'))->orderBy('id')->value('id');
            if (! $letter) {
                $letter = DB::table('endorsements')->insertGetId(['host_establishment_id' => $host[$code], 'program_id' => $program->id, 'academic_term_id' => $term->id,
                    'document_id' => $this->document($coordinator->id, $plan['letters'][$code], $dir.'endorsements/'.$code.'-endorsement-letter.pdf'),
                    'received_by' => $plan['htes'][$code]['Addressed To (Head of Office)'], 'received_on' => $rows->map(fn ($r) => $this->day($r['Letter Date']))->min(),
                    'uploaded_by' => $coordinator->id, 'dean_status' => 'approved', ...$ts]);
                $count('endorsement_letters_created');
            }
            foreach ($rows->pluck('Student ID')->unique() as $sid) {
                if (! DB::table('endorsement_student')->where('endorsement_id', $letter)->where('student_enrollment_id', $enrollment[(string) $sid])->exists()) {
                    DB::table('endorsement_student')->insert(['endorsement_id' => $letter, 'student_enrollment_id' => $enrollment[(string) $sid]]);
                    $count('endorsement_students_added');
                }
            }
        }

        Audit::record($coordinator, 'data.bscrim_real_batch_imported', $coordinator, ['batch' => $this->batch, 'program_term_id' => $programTermId, 'written' => $this->report['written'] ?? []], $program->id);
    }

    /** Fits the 40-character monitoring columns; only the make-up wording is long. */
    private function short(string $value): string
    {
        return str_replace(' at the in-campus unit', ', in-campus', $value);
    }
}
