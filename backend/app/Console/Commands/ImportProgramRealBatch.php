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
use PhpOffice\PhpSpreadsheet\Shared\Date;
use Smalot\PdfParser\Parser;

/**
 * Imports one REAL batch of a one-placement program (BSA or BSIT) from the coordinator's "FINAL DATA" folder.
 * Everything written is real (is_synthetic = 0) and never touches test records:
 * - BSA batch 2 -> real term AY2025-2026-2; BSIT batch 1 -> SY2025-2026-1ST, batch 2 -> AY2025-2026-2, batch 3 -> TERM-7495cg.
 * - BSA reuses its real companies, real MOAs and the "Supervisor Not Recorded" placeholder of each company (the workbook
 *   names no supervisor). BSIT companies, MOAs and supervisors come from the workbook (created once, reused later).
 * - A program term is added for a semester that has none, with the program's current requirement list.
 * - New students and supervisors get an active account with --password, changed at first sign-in. No e-mail (or an
 *   e-mail another real account already uses) means the account waits (pending) with the e-mail left blank.
 * - Hours: BSIT from the Daily Time Logs sheet, BSA from the weekly accomplishment report PDFs; both must match the
 *   monitoring sheet. Blank forms (a PDF with almost no text) are not attached as requirement files.
 * - The "Coordinator Labels" sheet is never imported (marked simulated, or not confirmed as real decisions).
 * Everything is checked first; any problem stops the import before a row is written. Dry run unless --apply.
 * It refuses to run twice for the same batch.
 */
class ImportProgramRealBatch extends Command
{
    protected $signature = 'internmatch:import-program-real
        {--program= : BSA or BSIT}
        {--dir= : The "FINAL DATA" folder (holds "BSA DATA" and "BSIT DATA")}
        {--batch= : Batch number}
        {--coordinator= : User id of the real practicum coordinator of the program}
        {--password= : Password for new accounts (they must change it at first sign-in)}
        {--apply : Write the records (otherwise a dry run)}';

    protected $description = 'Import a real BSA or BSIT batch from the coordinator folder; dry run unless --apply';

    private const TZ = 'Asia/Manila';

    private const PROGRAMS = [
        'BSA' => ['root' => 'BSA DATA', 'moa' => 'UM_Tagum_BSA_MOA', 'template' => 10, 'reports' => '5_Weekly_Accomplishment_Reports', 'course' => 'Accountancy Practicum',
            'files' => ['1_Resume.pdf' => 23, '2_Application_Letter.pdf' => 24, '3_Institutional_Requirements.pdf' => 25, '4_Endorsement_Letter_*.pdf' => 21],
            'batches' => [2 => ['folder' => 'BSA_Batch2_AY2025-2026_Second_Semester', 'book' => 'BSA_Real_Data_Batch2_AY2025-2026_2nd_Sem.xlsx', 'term' => 'AY2025-2026-2', 'year' => 2026]]],
        'BSIT' => ['root' => 'BSIT DATA', 'moa' => 'UM_Tagum_BSIT_MOA', 'template' => 1, 'reports' => '12_Weekly_Accomplishment_Reports', 'course' => 'Information Technology Practicum',
            'files' => ['01_Resume_Application_Letter.pdf' => 15, '02_Due_Diligence_Notarized.pdf' => 6, '03_Medical_Certificate.pdf' => 7, '04_Neuro_Exam.pdf' => 8,
                '05_Barangay_Clearance.pdf' => 9, '06_Cedula.pdf' => 10, '07_Police_Clearance.pdf' => 11, '08_NBI_Clearance.pdf' => 12, '09_Drug_Test.pdf' => 13, '10_Good_Moral_Certificate.pdf' => 14],
            'batches' => [
                1 => ['folder' => 'BSIT_Batch1_AY2025-2026_First_Semester', 'book' => 'BSIT_Real_Data_Batch1_AY2025-2026_1st_Sem.xlsx', 'term' => 'SY2025-2026-1ST', 'year' => 2025],
                2 => ['folder' => 'BSIT_Batch2_AY2025-2026_Second_Semester', 'book' => 'BSIT_Real_Data_Batch2_AY2025-2026_2nd_Sem.xlsx', 'term' => 'AY2025-2026-2', 'year' => 2026],
                3 => ['folder' => 'BSIT_Batch3_AY2026-2027_First_Semester', 'book' => 'BSIT_Real_Data_Batch3_AY2026-2027_1st_Sem.xlsx', 'term' => 'TERM-7495cg', 'year' => 2026],
            ]],
    ];

    /** A PDF with less text than this is an empty form (for example a medical certificate with nothing filled in). */
    private const BLANK_FORM = 300;

    private string $code = '';

    private array $prog = [];

    private array $cfg = [];

    private string $tag = '';

    private array $errors = [];

    private array $report = [];

    /** Student number => existing real student row. */
    private array $known = [];

    /** Student number => the workbook e-mail that is missing or belongs to another account (left blank). */
    private array $noEmail = [];

    public function handle(): int
    {
        ini_set('memory_limit', '2G');
        $this->code = strtoupper((string) $this->option('program'));
        $this->prog = self::PROGRAMS[$this->code] ?? [];
        $this->cfg = $this->prog['batches'][(int) $this->option('batch')] ?? [];
        if (! $this->cfg) {
            $this->error('--program must be BSA (batch 2) or BSIT (batch 1, 2 or 3).');

            return self::FAILURE;
        }
        $this->tag = $this->code.(int) $this->option('batch');
        $folder = rtrim((string) $this->option('dir'), '/').'/'.$this->prog['root'];
        $batch = $folder.'/'.$this->cfg['folder'];
        $book = $batch.'/02_Records/'.$this->cfg['book'];
        $coordinator = User::find((int) $this->option('coordinator'));
        $program = DB::table('programs')->where('code', $this->code)->first();
        $term = DB::table('academic_terms')->where('code', $this->cfg['term'])->where('is_synthetic', false)->first();
        if (! is_file($book) || ! $coordinator || $coordinator->role->value !== 'coordinator' || $coordinator->is_synthetic || ! $program || ! $term
            || ! DB::table('coordinator_program')->where('user_id', $coordinator->id)->where('program_id', $program->id)->exists()) {
            $this->error('Give --dir (the FINAL DATA folder) and --coordinator (a real coordinator of '.$this->code.'). Real term '.$this->cfg['term'].' must exist.');

            return self::FAILURE;
        }
        if (DB::table('placements')->where('is_synthetic', false)->where('source_id', 'like', 'R-'.$this->tag.'-%')->exists()) {
            $this->error($this->tag.' is already imported as real data; nothing was imported again.');

            return self::FAILURE;
        }
        $sheets = $this->workbook($book);
        $plan = $this->check($sheets, $folder, $batch, $program, $term);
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
            $rows = array_values(array_filter($sheet->toArray(null, true, false, false), fn ($r) => array_filter($r, fn ($c) => $c !== null && $c !== '')));
            $header = array_map(fn ($h) => trim((string) $h), $rows[0] ?? []);
            $out[$sheet->getTitle()] = array_map(fn ($r) => array_combine($header, array_map(fn ($c) => $this->cell($c), array_slice(array_pad($r, count($header), ''), 0, count($header)))), array_slice($rows, 1));
        }

        return $out;
    }

    /** Cells are read unformatted, so dates stay Excel serial numbers (see moment()); everything is kept as trimmed text. */
    private function cell(mixed $value): string
    {
        return CoordinatorWorkbook::text($value);
    }

    private function date(string $value): string
    {
        return $this->moment($value)->toDateString();
    }

    private function moment(string $value): CarbonImmutable
    {
        return is_numeric($value)
            ? CarbonImmutable::instance(Date::excelToDateTimeObject((float) $value, self::TZ))
            : CarbonImmutable::parse($value, self::TZ);
    }

    /** Time of day ("H:i") of a time cell; the date part of the cell is ignored (some lunch cells carry a dummy date). */
    private function clock(string $value): string
    {
        return $this->moment($value)->format('H:i');
    }

    private function at(string $date, string $time): CarbonImmutable
    {
        return CarbonImmutable::parse($date.' '.$time, self::TZ)->utc();
    }

    private function sid(string $id): string
    {
        return 'R-'.$this->tag.'-'.$id;
    }

    private function text(Parser $parser, string $file): string
    {
        try {
            return str_replace("\r", '', $parser->parseFile($file)->getText());
        } catch (\Throwable) {
            return '';
        }
    }

    /** BSA weekly accomplishment report: its days (date, activity, time in/out, hours), learnings and challenges. */
    private function report(Parser $parser, string $file, int $year): array
    {
        $text = $this->text($parser, $file);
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
                $current = ['date' => CarbonImmutable::parse("{$m[2]} {$m[3]} {$year}", self::TZ)->toDateString(), 'activity' => $m[4]];
                $line = '';
            } elseif ($current !== null) {
                $current['activity'] .= ' '.$line;
            }
            // Columns may run together ("...staff. 8:00 AM5:00 PM8"): the first time must follow a space.
            if ($current !== null && preg_match('/(?:^|\s)(\d{1,2}:\d{2} [AP]M|—)\s*(\d{1,2}:\d{2} [AP]M|—)\s*([\d.]+)\s*$/u', $current['activity'], $t)) {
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

    /** The town or city of an address: the part before the province ("..., Tagum City, Davao del Norte 8100"). */
    private function city(string $address): string
    {
        $parts = array_values(array_filter(array_map('trim', explode(',', $address))));
        $parts = array_values(array_filter($parts, fn ($p) => ! preg_match('/^Philippines/i', $p)));

        return count($parts) >= 2 ? trim(preg_replace('/\s*\d{4}$/', '', $parts[count($parts) - 2])) : trim(preg_replace('/\s*\d{4}$/', '', $parts[0] ?? ''));
    }

    /** Who the endorsement letter is addressed to: the line right after the letter date. */
    private function addressee(string $text): ?string
    {
        $lines = array_values(array_filter(array_map('trim', explode("\n", $text)), fn ($l) => $l !== ''));
        foreach ($lines as $i => $line) {
            if (preg_match('/^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/', $line)) {
                return isset($lines[$i + 1]) && ! str_starts_with($lines[$i + 1], 'Dear') ? $lines[$i + 1] : null;
            }
        }

        return null;
    }

    /** Validates every sheet, log and report; returns what write() needs. */
    private function check(array $S, string $folder, string $batch, object $program, object $term): array
    {
        $bsit = $this->code === 'BSIT';
        $need = ['Students Records', 'HTE Records', 'HTE Opportunities', 'Placement Records', 'Monitoring Records', 'Evaluation Records', 'Practicum Evaluation Scores',
            'HTE Evaluation Scores', 'Endorsement Letters', 'HTE Locations (approx)'];
        $bsit && array_push($need, 'HTE Supervisors', 'Daily Time Logs', 'Weekly Reports', 'Event Attendance', 'MOA Records');
        foreach ($need as $sheet) {
            isset($S[$sheet]) || $this->errors[] = "sheet {$sheet} is missing";
        }
        if ($this->errors) {
            return [];
        }
        $students = collect($S['Students Records'])->keyBy('Student ID');
        $htes = collect($S['HTE Records'])->keyBy('HTE ID');
        $opportunities = collect($S['HTE Opportunities'])->keyBy('HTE ID');
        $locations = collect($S['HTE Locations (approx)'])->keyBy('HTE ID');
        $placements = collect($S['Placement Records']);
        $monitoring = collect($S['Monitoring Records']);
        $letters = collect($S['Endorsement Letters'])->keyBy('Student ID');
        $template = DB::table('program_terms')->where('id', $this->prog['template'])->where('program_id', $program->id)->where('is_synthetic', false)->first();
        $template || $this->errors[] = 'the template program term '.$this->prog['template'].' is not a real '.$this->code.' program term';
        $requirementTypes = DB::table('program_term_requirements as r')->join('requirement_types as t', 't.id', '=', 'r.requirement_type_id')
            ->where('r.program_term_id', $this->prog['template'])->pluck('t.id', 't.name');
        $newAccounts = 0;

        foreach ($monitoring as $m) {
            foreach (['Attendance / Participation', 'Weekly / Periodic Reports', 'Completion Status'] as $f) {
                mb_strlen($m[$f]) <= 40 || $this->errors[] = "{$m['Monitoring Record ID']}: {$f} is over 40 characters";
            }
            DB::table('monitoring_records')->where('source_id', $this->sid($m['Monitoring Record ID']))->exists() && $this->errors[] = "{$m['Monitoring Record ID']}: already imported";
        }

        // Students: reuse a real student with the same number (only empty fields are filled), otherwise a new account.
        foreach ($students as $id => $s) {
            preg_match('/^\d{6}$/', (string) $id) || $this->errors[] = "student {$id}: not a 6-digit student number";
            $row = DB::table('students')->where('student_number', $id)->where('is_synthetic', false)->first(['id', 'user_id', 'sex']);
            if ($row) {
                $this->known[(string) $id] = $row;
                $other = DB::table('student_enrollments as e')->join('program_terms as p', 'p.id', '=', 'e.program_term_id')->where('e.student_id', $row->id)
                    ->where('e.is_synthetic', false)->where(fn ($q) => $q->where('p.program_id', '<>', $program->id)->orWhere('p.academic_term_id', '<>', $term->id))->exists();
                $other && $this->errors[] = "student {$id}: already enrolled in another program or semester";

                continue;
            }
            $newAccounts++;
            $email = $s['emails'] ?? '';
            if ($email === '' || ! filter_var($email, FILTER_VALIDATE_EMAIL) || DB::table('users')->where('email', $email)->where('is_synthetic', false)->exists()
                || $students->where('emails', $email)->count() > 1) {
                $this->noEmail[(string) $id] = $email;
            }
        }

        // Companies: BSA must already exist (real); BSIT ones are created once and reused by later batches.
        $host = $moa = $newHosts = [];
        foreach ($htes as $code => $h) {
            $opportunities->has($code) || $this->errors[] = "{$code}: opportunity missing";
            $host[$code] = DB::table('host_establishments')->where('is_synthetic', false)->whereNull('archived_at')
                ->where(fn ($q) => $q->where('source_id', $this->code.'-'.$code)->orWhereRaw('LOWER(name) = ?', [mb_strtolower($h['HTE Name'])]))->value('id');
            if (! $host[$code]) {
                $bsit ? $newHosts[] = $code : $this->errors[] = "{$code} {$h['HTE Name']}: the real company record is missing";
            }
        }
        if (! $bsit) {
            foreach ($host as $code => $id) {
                $moa[$code] = $id ? DB::table('moas as m')->join('moa_program as mp', 'mp.moa_id', '=', 'm.id')->where('mp.program_id', $program->id)
                    ->where('m.host_establishment_id', $id)->where('m.is_synthetic', false)->where('m.status', 'active')->orderByDesc('m.expires_on')->value('m.id') : null;
                $id && ! $moa[$code] && $this->errors[] = "{$code}: no active real MOA for {$this->code}";
            }
        }

        // BSIT MOAs from the sheet (file attached when the PDF names the reference); BSA keeps its real MOAs.
        $moaRows = [];
        if ($bsit) {
            $parser = new Parser;
            foreach ($S['MOA Records'] as $m) {
                $htes->has($m['HTE ID']) || $this->errors[] = "{$m['MOA Reference']}: unknown company {$m['HTE ID']}";
                $existing = DB::table('moas')->where('reference_number', $m['MOA Reference'])->first(['id', 'is_synthetic', 'host_establishment_id']);
                $existing && $existing->is_synthetic && $this->errors[] = "{$m['MOA Reference']}: this reference is used by a test MOA";
                $file = null;
                // The signed PDFs print no reference number, only "Series of <year>": a PDF belongs to the same
                // company's MOA of that year (UMTC-BSIT-MOA-<year>-...).
                foreach (glob($folder.'/'.$this->prog['moa'].'/'.$m['HTE ID'].'_MOA_*.pdf') as $pdf) {
                    preg_match('/Series of (\d{4})/', $this->text($parser, $pdf), $year) && str_contains($m['MOA Reference'], '-'.$year[1].'-') && $file = $pdf;
                }
                $moaRows[$m['HTE ID']] = [...$m, 'existing' => $existing?->id, 'file' => $file];
            }
            foreach ($htes->keys() as $code) {
                isset($moaRows[$code]) || $this->errors[] = "{$code}: no MOA record";
            }
        }

        // Supervisors: BSIT from the sheet (by e-mail), BSA the company's "Supervisor Not Recorded" placeholder.
        $supervisors = $bsit ? collect($S['HTE Supervisors'])->keyBy('Supervisor ID') : collect();
        $placeholder = [];
        foreach ($supervisors as $sid => $s) {
            $htes->has($s['HTE ID']) || $this->errors[] = "{$sid}: unknown company {$s['HTE ID']}";
            filter_var($s['Email'], FILTER_VALIDATE_EMAIL) || $this->errors[] = "{$sid}: e-mail";
            $user = DB::table('users')->where('email', $s['Email'])->where('is_synthetic', false)->first(['role']);
            $user ? ($user->role === 'supervisor' || $this->errors[] = "{$sid}: e-mail belongs to a real {$user->role} account") : $newAccounts++;
        }
        if (! $bsit) {
            foreach ($host as $code => $id) {
                $rows = $id ? DB::table('users as u')->join('host_establishment_user as h', 'h.user_id', '=', 'u.id')->where('h.host_establishment_id', $id)
                    ->where('u.role', 'supervisor')->where('u.is_synthetic', false)->pluck('u.id') : collect();
                $rows->count() === 1 ? $placeholder[$code] = $rows->first() : ($id && $this->errors[] = "{$code}: expected one real supervisor record, found {$rows->count()}");
            }
        }
        if ($newAccounts && mb_strlen((string) $this->option('password')) < 8) {
            $this->errors[] = "{$newAccounts} new accounts need --password (at least 8 characters)";
        }

        // Student folders, hours and reports.
        $folders = [];
        foreach (glob($batch.'/01_Requirements/Students/*/*', GLOB_ONLYDIR) as $dir) {
            $folders[substr(basename($dir), 0, 6)] = $dir;
        }
        $parser ??= new Parser;
        $logs = $bsit ? collect($S['Daily Time Logs'])->groupBy('Student ID') : collect();
        $weekly = $bsit ? collect($S['Weekly Reports'])->groupBy('Student ID') : collect();
        $byName = $supervisors->mapWithKeys(fn ($s, $id) => [$s['Supervisor Name'] => $id]);
        $work = [];
        foreach ($placements as $p) {
            $sid = $p['Student ID'];
            $students->has($sid) && $htes->has($p['HTE ID']) || $this->errors[] = "{$p['Placement ID']}: unknown student or company";
            $p['Placement Status'] === 'Completed' || $this->errors[] = "{$p['Placement ID']}: status {$p['Placement Status']} is not handled";
            isset($work[$sid]) && $this->errors[] = "{$sid}: more than one placement";
            $letter = $letters[$sid] ?? null;
            if (! $letter) {
                $this->errors[] = "{$sid}: no endorsement letter row (start and end dates)";

                continue;
            }
            $from = $this->date($letter['Start Date']);
            $to = $this->date($letter['End Date']);
            $days = [];
            $reports = [];
            $certifiers = [];
            if ($bsit) {
                foreach ($logs[$sid] ?? [] as $l) {
                    $l['HTE ID'] === $p['HTE ID'] || $this->errors[] = "{$l['Log ID']}: another company than the placement";
                    $date = $this->date($l['Date']);
                    if (str_starts_with($l['Status'], 'Absent')) {
                        $days[] = ['date' => $date, 'in' => null, 'out' => null, 'hours' => 0.0, 'note' => $l['Status'], 'source' => $l['Log ID']];

                        continue;
                    }
                    $l['Status'] === 'Certified' || $this->errors[] = "{$l['Log ID']}: unknown status {$l['Status']}";
                    $byName->has($l['Certified By']) ? $certifiers[$l['Certified By']] = true : $this->errors[] = "{$l['Log ID']}: certified by an unknown supervisor {$l['Certified By']}";
                    $break = $l['Lunch Out'] !== '' && $l['Lunch In'] !== ''
                        ? (int) CarbonImmutable::parse($date.' '.$this->clock($l['Lunch Out']))->diffInMinutes(CarbonImmutable::parse($date.' '.$this->clock($l['Lunch In']))) : 0;
                    $days[] = ['date' => $date, 'in' => $this->clock($l['Time In']), 'out' => $this->clock($l['Time Out']), 'break' => $break, 'hours' => (float) $l['Hours'], 'note' => null, 'source' => $l['Log ID']];
                }
                foreach ($weekly[$sid] ?? [] as $w) {
                    $file = ($folders[$sid] ?? '').sprintf('/%s/Week_%02d.pdf', $this->prog['reports'], (int) $w['Week No.']);
                    is_file($file) || $this->errors[] = "{$sid} week {$w['Week No.']}: weekly report PDF missing";
                    $reports[] = ['week' => (int) $w['Week No.'], 'from' => $this->date($w['Week From']), 'to' => $this->date($w['Week To']), 'hours' => (float) $w['Hours This Week'],
                        'activities' => $w['Activities'], 'learnings' => $w['Learnings'], 'status' => $w['Supervisor Status'], 'file' => $file, 'source' => $w['Report ID']];
                }
                count($certifiers) === 1 || $this->errors[] = "{$sid}: ".count($certifiers).' supervisors certified the logs (expected one)';
                abs(array_sum(array_column($reports, 'hours')) - array_sum(array_column($days, 'hours'))) < 0.01
                    || $this->errors[] = "{$sid}: weekly reports add up to ".array_sum(array_column($reports, 'hours')).' h, the daily logs to '.array_sum(array_column($days, 'hours'));
            } else {
                foreach (glob(($folders[$sid] ?? '-').'/'.$this->prog['reports'].'/Week_*.pdf') as $file) {
                    $r = $this->report($parser, $file, $this->cfg['year']);
                    $r['days'] || $this->errors[] = "{$sid} ".basename($file).': no days found';
                    if (! $r['days']) {
                        continue;
                    }
                    $reports[] = ['week' => (int) preg_replace('/\D/', '', basename($file)), 'from' => min(array_column($r['days'], 'date')), 'to' => max(array_column($r['days'], 'date')),
                        'hours' => array_sum(array_column($r['days'], 'hours')), 'report' => $r, 'file' => $file, 'status' => 'Approved'];
                    foreach ($r['days'] as $d) {
                        $days[] = ['date' => $d['date'], 'in' => $d['in'] ? CarbonImmutable::parse($d['in'])->format('H:i') : null, 'out' => $d['out'] ? CarbonImmutable::parse($d['out'])->format('H:i') : null,
                            'break' => null, 'hours' => $d['hours'], 'note' => $d['in'] ? $d['activity'] : 'Absent: '.$d['activity'], 'source' => null];
                    }
                }
                $reports || $this->errors[] = "{$sid}: no weekly report PDFs";
            }
            $total = array_sum(array_column($days, 'hours'));
            array_filter($days, fn ($d) => $d['date'] < $from || $d['date'] > $to) && $this->errors[] = "{$sid}: a logged day is outside {$from} to {$to}";
            count(array_unique(array_column($days, 'date'))) === count($days) || $this->errors[] = "{$sid}: the same day is logged twice";
            foreach ($days as $d) {
                $d['in'] !== null && $d['out'] <= $d['in'] && $this->errors[] = "{$sid} {$d['date']}: time out is not after time in";
            }
            $final = $monitoring->where('Student ID', $sid)->where('Completion Status', 'Completed')->first();
            $final && abs((float) $final['Completed / Accumulated Hours'] - $total) < 0.01
                || $this->errors[] = "{$sid}: hours add up to {$total}, the final monitoring record says ".($final['Completed / Accumulated Hours'] ?? 'nothing');
            abs((float) $students[$sid]['Required Internship Hours'] - $total) < 0.01 || $this->errors[] = "{$sid}: {$total} h logged, {$students[$sid]['Required Internship Hours']} h required";
            $work[$sid] = ['placement' => $p, 'from' => $from, 'to' => $to, 'days' => $days, 'reports' => $reports, 'total' => $total,
                'supervisor' => $bsit ? $byName[array_key_first($certifiers) ?? ''] ?? null : null];
        }
        foreach ($monitoring as $m) {
            isset($work[$m['Student ID']]) || $this->errors[] = "{$m['Monitoring Record ID']}: student has no placement";
            if (! isset($work[$m['Student ID']])) {
                continue;
            }
            $upTo = array_sum(array_column(array_filter($work[$m['Student ID']]['days'], fn ($d) => $d['date'] <= $this->date($m['Monitoring Date'])), 'hours'));
            abs($upTo - (float) $m['Completed / Accumulated Hours']) < 0.01 || $this->errors[] = "{$m['Monitoring Record ID']}: {$m['Completed / Accumulated Hours']} h on the sheet, {$upTo} h logged by that date";
        }

        // Requirement files (blank forms skipped) and seminars attended (BSIT).
        $files = [];
        $blank = [];
        foreach ($students->keys() as $sid) {
            $sid = (string) $sid;
            isset($folders[$sid]) || $this->errors[] = "{$sid}: student folder missing";
            foreach ($this->prog['files'] as $pattern => $typeId) {
                $path = glob(($folders[$sid] ?? '-').'/'.$pattern)[0] ?? null;
                if (! $path) {
                    continue;
                }
                if (mb_strlen(trim($this->text($parser, $path))) < self::BLANK_FORM) {
                    $blank[basename($path)] = ($blank[basename($path)] ?? 0) + 1;

                    continue;
                }
                $files[$sid][$typeId] = $path;
            }
        }
        $events = [];
        foreach ($bsit ? $S['Event Attendance'] : [] as $a) {
            $type = $requirementTypes[$a['Event']] ?? null;
            $type || $this->errors[] = "{$a['Attendance ID']}: event {$a['Event']} is not on the requirement list";
            $students->has($a['Student ID']) || $this->errors[] = "{$a['Attendance ID']}: unknown student";
            if ($type && $a['Attendance'] === 'Attended' && $a['Coordinator Confirmation'] === 'Confirmed') {
                $events[] = ['student' => $a['Student ID'], 'type' => $type, 'date' => $this->date($a['Event Date'])];
            }
        }

        // Endorsement letters: one PDF per company; the addressee is read from the letter.
        $letterFiles = [];
        foreach ($letters->pluck('HTE ID')->unique() as $code) {
            $pdf = glob($batch.'/01_Requirements/Endorsement_Letters_per_HTE/'.$code.'_*.pdf')[0] ?? null;
            $to = $pdf ? $this->addressee($this->text($parser, $pdf)) : null;
            $pdf && $to || $this->errors[] = "{$code}: endorsement letter PDF or its addressee not found";
            $letterFiles[$code] = ['file' => $pdf, 'to' => $to];
        }
        $existingTerm = DB::table('program_terms')->where('program_id', $program->id)->where('academic_term_id', $term->id)->where('is_synthetic', false)->first();

        $this->report['source'] = ['batch' => $this->tag, 'term' => $term->code.' ('.$term->name.')',
            'program_term' => $existingTerm ? 'reuse real program term '.$existingTerm->id : 'new real program term (requirements copied from program term '.$this->prog['template'].')',
            'students' => $students->count(), 'students_already_real' => array_keys($this->known), 'students_new' => $students->count() - count($this->known),
            'accounts_without_email' => count($this->noEmail), 'emails_left_blank_used_elsewhere' => array_filter($this->noEmail),
            'companies' => $htes->count(), 'companies_new' => $newHosts, 'supervisors' => $bsit ? $supervisors->count() : 'company placeholders '.implode(',', $placeholder),
            'moa' => $bsit ? array_map(fn ($m) => $m['MOA Reference'].($m['existing'] ? ' (exists)' : '').($m['file'] ? ' + file' : ' (no file)'), $moaRows) : 'reuse real MOAs '.implode(',', $moa),
            'placements' => count($work), 'hours_per_student' => array_count_values(array_map(fn ($w) => (string) $w['total'], $work)),
            'days_logged' => array_sum(array_map(fn ($w) => count(array_filter($w['days'], fn ($d) => $d['in'] !== null)), $work)),
            'absent_days' => array_sum(array_map(fn ($w) => count(array_filter($w['days'], fn ($d) => $d['in'] === null)), $work)),
            'weekly_reports' => array_sum(array_map(fn ($w) => count($w['reports']), $work)), 'monitoring_records' => $monitoring->count(),
            'supervisor_evaluations' => count($S['Practicum Evaluation Scores']), 'hte_evaluations' => count($S['HTE Evaluation Scores']),
            'requirement_files' => array_sum(array_map('count', $files)), 'blank_forms_not_attached' => $blank, 'seminars_attended' => count($events),
            'endorsement_letters' => array_map(fn ($l) => $l['to'], $letterFiles),
            'company_cities' => $htes->map(fn ($h) => $this->city($h['HTE Address']))->all(),
            'not_imported' => ['Coordinator Labels (simulated or not confirmed real)', 'HTE acceptance letters', 'Coordinator HTE evaluation PDFs', 'DTR, certificates and other files with no matching requirement']];

        return compact('students', 'htes', 'opportunities', 'locations', 'monitoring', 'supervisors', 'placeholder', 'folders', 'work', 'files', 'events', 'letterFiles', 'host', 'moa', 'moaRows', 'existingTerm', 'template');
    }

    private function document(int $uploader, string $source, string $path): int
    {
        $bytes = file_get_contents($source);
        Storage::disk('local')->put($path, $bytes);

        return DB::table('documents')->insertGetId(['uploaded_by' => $uploader, 'disk' => 'local', 'path' => $path, 'original_name' => basename($source),
            'mime_type' => 'application/pdf', 'size_bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'is_synthetic' => false, 'created_at' => now(), 'updated_at' => now()]);
    }

    /** A real competency with this name (created if only a test one exists), on the program's list. */
    private function competency(string $name, int $programId): int
    {
        $name = trim($name);
        $id = DB::table('competencies')->where('is_synthetic', false)->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])->value('id')
            ?? DB::table('competencies')->insertGetId(['code' => Str::upper(Str::limit($this->code, 4, '')).'-'.Str::upper(Str::slug($name)).'-'.Str::lower(Str::random(4)), 'name' => Str::ucfirst($name),
                'description' => null, 'is_active' => true, 'is_synthetic' => false, 'source_id' => $this->code.'-REAL', 'created_at' => now(), 'updated_at' => now()]);
        if (! DB::table('program_competencies')->where('program_id', $programId)->where('competency_id', $id)->exists()) {
            DB::table('program_competencies')->insert(['program_id' => $programId, 'competency_id' => $id, 'created_at' => now(), 'updated_at' => now()]);
        }

        return $id;
    }

    private function skills(string $list): array
    {
        return array_values(array_unique(array_filter(array_map('trim', explode(';', $list)))));
    }

    private function write(array $S, array $plan, object $program, object $term, User $coordinator): void
    {
        $now = now();
        $ts = ['created_at' => $now, 'updated_at' => $now];
        $real = ['is_synthetic' => false];
        $dir = strtolower($this->tag).'-real/';
        $bsit = $this->code === 'BSIT';
        $count = function (string $key, int $by = 1) {
            $this->report['written'][$key] = ($this->report['written'][$key] ?? 0) + $by;
        };
        $password = (string) $this->option('password');
        $hash = $password !== '' ? Hash::make($password) : null;
        $host = $plan['host'];
        $moa = $plan['moa'];
        $closed = $term->ends_on < $now->toDateString();

        // Program term of this semester: reuse the real one, or add it with the program's current requirement list.
        if ($plan['existingTerm']) {
            $programTermId = $plan['existingTerm']->id;
        } else {
            $template = $plan['template'];
            $programTermId = DB::table('program_terms')->insertGetId(['program_id' => $program->id, 'academic_term_id' => $term->id, 'required_minutes' => $template->required_minutes,
                'program_features' => $template->program_features, 'source_id' => $this->code.'-REAL-B'.(int) $this->option('batch'), ...$ts, ...$real]);
            foreach (DB::table('program_term_requirements')->where('program_term_id', $template->id)->get() as $r) {
                DB::table('program_term_requirements')->insert(['program_term_id' => $programTermId, 'requirement_type_id' => $r->requirement_type_id, 'is_required' => $r->is_required,
                    'required_before_deployment' => $r->required_before_deployment, ...$ts]);
            }
            $count('program_term_created');
        }
        $requirement = DB::table('program_term_requirements')->where('program_term_id', $programTermId)->pluck('id', 'requirement_type_id');

        // BSIT companies and MOAs (created once, reused by later batches).
        foreach ($plan['htes'] as $code => $h) {
            if (! $host[$code]) {
                $l = $plan['locations'][$code] ?? [];
                $host[$code] = DB::table('host_establishments')->insertGetId(['code' => $this->code.'-'.$code, 'name' => $h['HTE Name'], 'industry' => $h['Industry / Business Type'] ?: null,
                    'address' => $h['HTE Address'], 'city' => $this->city($h['HTE Address']),
                    'latitude' => is_numeric($l['Latitude'] ?? null) ? (float) $l['Latitude'] : null, 'longitude' => is_numeric($l['Longitude'] ?? null) ? (float) $l['Longitude'] : null,
                    'is_active' => $h['HTE Status'] === 'Active', 'in_campus' => false, 'source_id' => $this->code.'-'.$code, ...$ts, ...$real]);
                $count('companies_created');
            }
            if ($bsit) {
                $m = $plan['moaRows'][$code];
                if ($m['existing']) {
                    $moa[$code] = $m['existing'];
                } else {
                    $expires = $this->date($m['Valid Until']);
                    $moa[$code] = DB::table('moas')->insertGetId(['host_establishment_id' => $host[$code], 'reference_number' => $m['MOA Reference'],
                        'status' => $m['Status'] === 'Active' && $expires >= $now->toDateString() ? 'active' : 'expired', 'effective_on' => $this->date($m['Effective From']), 'expires_on' => $expires,
                        'max_interns_per_term' => is_numeric($m['Max Interns per Term']) ? (int) $m['Max Interns per Term'] : null,
                        'document_id' => $m['file'] ? $this->document($coordinator->id, $m['file'], 'moas/'.$m['MOA Reference'].'.pdf') : null,
                        'is_institution_wide' => false, 'source_id' => $m['MOA Reference'], ...$ts, ...$real]);
                    DB::table('moa_program')->insert(['moa_id' => $moa[$code], 'program_id' => $program->id, ...$ts]);
                    $count('moas_created');
                }
            }
        }

        // Supervisors: BSIT from the sheet, linked to their company; BSA the company placeholder.
        $supervisorUser = [];
        foreach ($plan['supervisors'] as $id => $s) {
            $uid = DB::table('users')->where('email', $s['Email'])->where('is_synthetic', false)->value('id');
            if (! $uid) {
                $uid = DB::table('users')->insertGetId(['name' => $s['Supervisor Name'], 'email' => $s['Email'], 'role' => 'supervisor', 'status' => AccountStatus::Active->value,
                    'email_verified_at' => $now, 'password' => $hash, 'must_change_password' => true, 'source_id' => $this->code.'-'.$id, ...$ts, ...$real]);
                $count('supervisor_accounts_created');
            }
            if (! DB::table('host_establishment_user')->where('host_establishment_id', $host[$s['HTE ID']])->where('user_id', $uid)->exists()) {
                DB::table('host_establishment_user')->insert(['host_establishment_id' => $host[$s['HTE ID']], 'user_id' => $uid, ...$ts]);
            }
            $supervisorUser[$id] = $uid;
        }

        // Capacity and opportunities of this semester (no dates: the workbook gives none).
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
                'qualifications' => $o['Required Qualifications'].'. Other requirements: '.$o['Other Requirements'].'.',
                'min_year_level' => str_contains(strtolower($o['Required Qualifications']), '4th-year') ? 4 : null,
                'requires_cleared_requirements' => str_contains(strtolower($o['Required Qualifications']), 'requirements cleared'),
                'capacity' => (int) $o['Available Slots'], 'status' => $closed ? 'closed' : 'published', 'starts_on' => null, 'ends_on' => null,
                'source_id' => $this->sid($o['Opportunity ID']), ...$ts, ...$real]);
            DB::table('opportunity_program')->insert(['opportunity_id' => $opportunity[$code], 'program_id' => $program->id, 'capacity' => (int) $o['Available Slots'], ...$ts]);
            foreach ($this->skills($o['Required Skills / Competencies']) as $skill) {
                DB::table('opportunity_competency')->insert(['opportunity_id' => $opportunity[$code], 'competency_id' => $this->competency($skill, $program->id), 'is_required' => true, ...$ts]);
            }
            $count('opportunities_created');
        }

        // Students, enrollment, requirement files and seminars.
        $enrollment = $userOf = [];
        $letterDate = collect($S['Endorsement Letters'])->mapWithKeys(fn ($l) => [$l['Student ID'] => $this->date($l['Letter Date'])]);
        foreach ($plan['students'] as $sid => $s) {
            $sid = (string) $sid;
            $eligible = $s['Internship Eligibility'] === 'Eligible';
            $sex = in_array(strtolower($s['Sex'] ?? ''), ['male', 'female'], true) ? strtolower($s['Sex']) : null;
            $approvedAt = $this->at($letterDate[$sid] ?? $term->starts_on, '08:00');
            if ($known = $this->known[$sid] ?? null) {
                $studentId = $known->id;
                $uid = $userOf[$sid] = $known->user_id;
                if ($known->sex === null && $sex !== null) {
                    DB::table('students')->where('id', $studentId)->update(['sex' => $sex, 'updated_at' => $now]);
                    $count('existing_students_sex_filled');
                }
            } else {
                $blank = array_key_exists($sid, $this->noEmail);
                $uid = $userOf[$sid] = DB::table('users')->insertGetId(['name' => $s['Student Name'], 'email' => $blank ? null : $s['emails'], 'role' => 'student',
                    'status' => $blank ? AccountStatus::Pending->value : AccountStatus::Active->value, 'email_verified_at' => $blank ? null : $now, 'password' => $hash,
                    'must_change_password' => true, 'source_id' => $this->code.'-'.$sid, ...$ts, ...$real]);
                $studentId = DB::table('students')->insertGetId(['user_id' => $uid, 'student_number' => $sid, 'sex' => $sex, 'source_id' => $this->code.'-'.$sid, ...$ts, ...$real]);
                $certificates = array_map(fn ($c) => ['name' => $c, 'issuer' => null, 'year' => null], $this->skills($s['Certifications / Relevant Training']));
                DB::table('user_profiles')->insert(['user_id' => $uid, 'contact_number' => preg_replace('/\D/', '', $s['Contact Number'] ?? '') ?: null, 'address' => $s['Student Address'] ?: null,
                    'certificates' => $certificates ? json_encode($certificates) : null, ...$ts]);
                foreach ($this->skills($s['Skills / Competencies']) as $skill) {
                    DB::table('student_competencies')->insert(['student_id' => $studentId, 'competency_id' => $this->competency($skill, $program->id), 'level' => null, ...$ts]);
                }
                $count('student_accounts_created');
                $blank && $count('student_accounts_pending_no_email');
            }
            $enrollment[$sid] = DB::table('student_enrollments')->where('student_id', $studentId)->where('program_term_id', $programTermId)->value('id')
                ?? DB::table('student_enrollments')->insertGetId(['student_id' => $studentId, 'program_term_id' => $programTermId, 'year_level' => (int) $s['Year Level'],
                    'required_minutes' => (int) round((float) $s['Required Internship Hours'] * 60), 'status' => 'enrolled', 'enrolled_on' => $term->starts_on,
                    'academic_eligibility_confirmed' => $eligible, 'eligibility_confirmed_by' => $eligible ? $coordinator->id : null, 'eligibility_confirmed_at' => $eligible ? $approvedAt : null,
                    'eligibility_note' => ($s['Section'] ?? '') !== '' ? 'Section '.$s['Section'] : null, 'source_id' => $this->code.'-'.$sid, ...$ts, ...$real]);
            $count('enrollments');
            foreach ($plan['files'][$sid] ?? [] as $typeId => $path) {
                if (! isset($requirement[$typeId])
                    || DB::table('requirement_submissions')->where('student_enrollment_id', $enrollment[$sid])->where('program_term_requirement_id', $requirement[$typeId])->exists()) {
                    continue;
                }
                $submission = DB::table('requirement_submissions')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'program_term_requirement_id' => $requirement[$typeId], 'program_term_id' => $programTermId,
                    'document_id' => $this->document($uid, $path, $dir.'requirements/'.$sid.'-'.basename($path)), 'revision' => 1, 'status' => 'approved', 'submitted_at' => $approvedAt->subHours(2), ...$ts]);
                DB::table('requirement_reviews')->insert(['requirement_submission_id' => $submission, 'reviewed_by' => $coordinator->id, 'decision' => 'approved', 'comments' => null,
                    'reviewed_at' => $approvedAt, 'is_synthetic' => false, ...$ts]);
                $count('requirement_files');
            }
        }
        foreach ($plan['events'] as $e) {
            $req = $requirement[$e['type']] ?? null;
            if ($req && ! DB::table('event_attendances')->where('student_enrollment_id', $enrollment[$e['student']])->where('program_term_requirement_id', $req)->exists()) {
                DB::table('event_attendances')->insert(['student_enrollment_id' => $enrollment[$e['student']], 'program_term_requirement_id' => $req, 'program_term_id' => $programTermId,
                    'attended_on' => $e['date'], 'confirmed_by' => $coordinator->id, 'confirmed_at' => $this->at($e['date'], '17:00'), ...$ts]);
                $count('seminars_attended');
            }
        }

        // Placements with hours, absences and weekly journals.
        $placementOf = [];
        foreach ($plan['work'] as $sid => $w) {
            $sid = (string) $sid;
            $code = $w['placement']['HTE ID'];
            $supervisor = $bsit ? $supervisorUser[$w['supervisor']] : $plan['placeholder'][$code];
            $id = DB::table('placements')->insertGetId(['student_enrollment_id' => $enrollment[$sid], 'host_establishment_id' => $host[$code], 'opportunity_id' => $opportunity[$code],
                'moa_id' => $moa[$code], 'supervisor_id' => $supervisor, 'status' => 'completed', 'starts_on' => $w['from'], 'ends_on' => $w['to'],
                'completed_at' => $this->at($w['to'], '17:00'), 'completed_by' => $coordinator->id, 'source_id' => $this->sid($w['placement']['Placement ID']), ...$ts, ...$real]);
            $minutes = 0;
            foreach ($w['days'] as $d) {
                if ($d['in'] === null) {
                    DB::table('attendance_absences')->insert(['placement_id' => $id, 'absent_on' => $d['date'], 'source_id' => $d['source'] ? $this->sid($d['source']) : 'R-ABS-'.$id.'-'.$d['date'], ...$ts, ...$real]);
                    $count('absences');

                    continue;
                }
                $in = $this->at($d['date'], $d['in']);
                $out = $this->at($d['date'], $d['out']);
                $credited = (int) round($d['hours'] * 60);
                $minutes += $credited;
                DB::table('time_logs')->insert(['placement_id' => $id, 'work_date' => $d['date'], 'time_in' => $in, 'time_out' => $out,
                    'break_minutes' => $d['break'] ?? max(0, (int) $in->diffInMinutes($out) - $credited), 'credited_minutes' => $credited, 'hours' => $d['hours'], 'status' => 'verified',
                    'verified_by' => $supervisor, 'verified_at' => $out, 'notes' => $d['note'], ...$ts, ...$real]);
                $count('time_logs');
            }
            DB::table('placements')->where('id', $id)->update(['certified_minutes' => $minutes, 'hours_certified_at' => $this->at($w['to'], '17:00'), 'hours_certified_by' => $coordinator->id]);
            foreach ($w['reports'] as $r) {
                if ($bsit) {
                    $content = 'Week '.$r['week'].' ('.$r['from'].' to '.$r['to'].', '.$r['hours'].' h)'."\n\nActivities: ".$r['activities'].($r['learnings'] ? "\n\nLearnings: ".$r['learnings'] : '');
                } else {
                    $content = implode("\n", array_map(fn ($d) => CarbonImmutable::parse($d['date'])->format('D, M j').': '.$d['activity'].($d['in'] ? " ({$d['in']} to {$d['out']}, {$d['hours']} h)" : ''), $r['report']['days']))
                        .($r['report']['learnings'] ? "\n\nLearnings: ".$r['report']['learnings'] : '').($r['report']['challenges'] ? "\n\nChallenges: ".$r['report']['challenges'] : '');
                }
                DB::table('journal_entries')->insert(['placement_id' => $id, 'week_starts_on' => CarbonImmutable::parse($r['from'])->startOfWeek()->toDateString(), 'content' => $content,
                    'document_id' => $this->document($userOf[$sid], $r['file'], $dir.'reports/'.$sid.'-'.basename($r['file'])),
                    'status' => $r['status'] === 'Approved' ? 'approved' : 'submitted', 'submitted_at' => $this->at($r['to'], '17:00'),
                    'source_id' => isset($r['source']) ? $this->sid($r['source']) : null, ...$ts, ...$real]);
                $count('journal_entries');
            }
            $placementOf[$sid] = $id;
            $count('placements_completed');
        }

        // Monitoring records (midpoint and final).
        foreach ($plan['monitoring'] as $m) {
            $w = $plan['work'][$m['Student ID']];
            $date = $this->date($m['Monitoring Date']);
            DB::table('monitoring_records')->insert(['source_id' => $this->sid($m['Monitoring Record ID']), 'placement_id' => $placementOf[$m['Student ID']],
                'monitoring_date' => $date, 'hours_rendered' => $m['Completed / Accumulated Hours'],
                'days_absent' => count(array_filter($w['days'], fn ($d) => $d['in'] === null && $d['date'] <= $date)),
                'attendance_status' => $m['Attendance / Participation'], 'weekly_logs_submitted' => 1, 'accomplishment_report' => $m['Weekly / Periodic Reports'],
                'monitoring_visit' => str_contains(strtolower($m['Monitoring Method']), 'visit'), 'issues_concerns' => trim($m['Monitoring Remarks / Concerns'].($m['Action Taken'] ? ' Action: '.$m['Action Taken'].'.' : '')) ?: null,
                'monitoring_status' => $m['Completion Status'], 'approved_by' => $coordinator->id, ...$ts, ...$real]);
            $count('monitoring_records');
        }

        // Supervisor evaluations on the official form F-13050-010.
        $form = DB::table('evaluation_rubrics')->where('code', 'F-13050-010')->where('is_synthetic', false)->orderByDesc('version')->first();
        $criteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $form->id)->orderBy('sort_order')->get(['id', 'name']);
        $columns = ['Career-Specific' => 'Career-Specific Avg (7 items)', 'Professionalism' => 'Professionalism', 'Job Maturity' => 'Job Maturity', 'Communication Skills' => 'Communication Skills',
            'Productivity' => 'Productivity', 'Leadership' => 'Leadership', 'Critical Thinking' => 'Critical Thinking Skills', 'Excellence' => 'Excellence', 'Innovation' => 'Innovation',
            'Teamwork' => 'Teamwork', 'Honesty' => 'Honesty & Integrity'];
        $remarks = collect($S['Evaluation Records'])->keyBy('Evaluation ID');
        foreach ($S['Practicum Evaluation Scores'] as $e) {
            $pid = $placementOf[$e['Student ID']];
            $r = $remarks[$e['Evaluation ID']];
            $at = $this->at($this->date($r['Evaluation Date / Period']), '17:00');
            $evaluationId = DB::table('evaluations')->insertGetId(['placement_id' => $pid, 'evaluation_rubric_id' => $form->id,
                'evaluator_id' => DB::table('placements')->where('id', $pid)->value('supervisor_id'), 'period' => 'Final', 'status' => 'submitted',
                'comments' => $r['Performance Remarks'].' Overall: '.$e['Overall Result'].' ('.$e['Overall Avg'].').',
                'form_details' => json_encode(['course' => $this->prog['course'], 'department' => DB::table('opportunities')->where('id', $opportunity[$e['HTE ID']])->value('title')]),
                'submitted_at' => $at, 'source_id' => $this->sid($e['Evaluation ID']), 'created_at' => $at, 'updated_at' => $at, ...$real]);
            foreach ($criteria as $c) {
                $key = collect($columns)->keys()->first(fn ($k) => str_contains($c->name, $k) || ($k === 'Teamwork' && str_contains($c->name, 'Gana')));
                DB::table('evaluation_scores')->insert(['evaluation_id' => $evaluationId, 'evaluation_criterion_id' => $c->id, 'evaluation_rubric_id' => $form->id, 'score' => (float) $e[$columns[$key]],
                    'comments' => $key === 'Career-Specific' ? 'Average of 7 career-specific tasks.' : null, 'created_at' => $at, 'updated_at' => $at]);
            }
            $count('supervisor_evaluations');
        }

        // HTE evaluations (F-13050-026): by each student, and by the coordinator per company.
        $hteForm = DB::table('evaluation_rubrics')->where('code', 'F-13050-026')->where('is_synthetic', false)->orderByDesc('version')->first();
        $hteCriteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $hteForm->id)->orderBy('sort_order')->get(['id', 'name']);
        $byName = $plan['students']->mapWithKeys(fn ($s, $sid) => [$s['Student Name'] => (string) $sid]);
        foreach ($S['HTE Evaluation Scores'] as $e) {
            $student = $e['Evaluator Role'] === 'Student-Trainee';
            $sid = $byName[$e['Evaluator']] ?? null;
            $pid = $student ? ($placementOf[$sid] ?? null)
                : DB::table('placements')->where('is_synthetic', false)->where('host_establishment_id', $host[$e['HTE ID']])->where('source_id', 'like', 'R-'.$this->tag.'-%')->orderBy('id')->value('id');
            if (! $pid || ($student && DB::table('placements')->where('id', $pid)->value('host_establishment_id') != $host[$e['HTE ID']])) {
                $count('hte_evaluations_without_placement');

                continue;
            }
            $end = DB::table('placements')->where('id', $pid)->value('ends_on');
            $at = $this->at(CarbonImmutable::parse($end)->toDateString(), '17:00');
            $evaluationId = DB::table('evaluations')->insertGetId(['placement_id' => $pid, 'evaluation_rubric_id' => $hteForm->id, 'evaluator_id' => $student ? $userOf[$sid] : $coordinator->id,
                'period' => $student ? 'HTE evaluation' : 'HTE evaluation (coordinator)', 'status' => 'submitted',
                'comments' => $e['Interpretation'].' (overall mean '.$e['Overall Mean'].'). One mean per section, given to each item of that section.',
                'form_details' => json_encode(['subject' => $this->prog['course'], 'company_department' => DB::table('opportunities')->where('id', $opportunity[$e['HTE ID']])->value('title')]),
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
                    'document_id' => $this->document($coordinator->id, $plan['letterFiles'][$code]['file'], $dir.'endorsements/'.$code.'-endorsement-letter.pdf'),
                    'received_by' => $plan['letterFiles'][$code]['to'], 'received_on' => $rows->map(fn ($r) => $this->date($r['Letter Date']))->min(),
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

        Audit::record($coordinator, 'data.program_real_batch_imported', $coordinator, ['batch' => $this->tag, 'program_term_id' => $programTermId, 'written' => $this->report['written'] ?? []], $program->id);
    }
}
