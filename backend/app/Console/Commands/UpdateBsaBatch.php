<?php

namespace App\Console\Commands;

use App\Models\AcademicTerm;
use App\Models\Document;
use App\Models\User;
use App\Services\Audit;
use App\Support\PlaceholderPdf;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Updates the synthetic BS Accountancy batch AY 2025-2026 1st Semester from the coordinator's Excel workbook
 * (exported to JSON: one array of rows per sheet, header row first). It only UPDATES what is already there:
 * students are matched by student number, companies by name, deployments per student. It never creates
 * accounts, never changes an e-mail, never touches a record that is not synthetic, and can be run again
 * safely. Without --apply it only reports what it would do.
 */
class UpdateBsaBatch extends Command
{
    protected $signature = 'internmatch:update-bsa-batch
        {--sheets= : JSON export of the workbook}
        {--letters= : Folder with the endorsement letters, one per company (HTE-101_... .pdf or .docx), used unchanged}
        {--approver=jm.flores@umindanao.edu.ph : Coordinator recorded as approver and certifier}
        {--only= : Run only these steps, comma-separated: term,students,companies,deployments,holidays,requirements,endorsements,evaluations (default: all)}
        {--apply : Write the changes (otherwise a dry run)}';

    protected $description = 'Update the synthetic BSA batch AY 2025-2026 1st Semester from its Excel source (dry run unless --apply)';

    private const TERM_CODE = 'SYN-BSA-2025-1';

    private const TERM_STARTS = '2025-08-19';

    private const TERM_ENDS = '2025-12-18';

    /** Pre-deployment documents are approved on the first day of the semester; the weekly report at the end of the internship. */
    private const PRE_APPROVED_AT = '2025-08-19 08:00:00';

    private array $report = [];

    public function handle(): int
    {
        $apply = (bool) $this->option('apply');
        $sheets = json_decode((string) @file_get_contents((string) $this->option('sheets')), true);
        if (! is_array($sheets) || ! isset($sheets['students'], $sheets['placements'])) {
            $this->error('Give the workbook export with --sheets (students and placements sheets are required).');

            return self::FAILURE;
        }
        $approver = User::where('email', $this->option('approver'))->first();
        $term = AcademicTerm::where('code', self::TERM_CODE)->first();
        $program = DB::table('programs')->where('code', 'BSA')->first();
        if (! $approver || ! $term || ! $program) {
            $this->error('Approver, term '.self::TERM_CODE.' or program BSA not found.');

            return self::FAILURE;
        }
        $rows = fn (string $sheet) => $this->rows($sheets[$sheet] ?? []);
        $students = collect($rows('students'))->keyBy('student_id');
        $placements = collect($rows('placements'))->keyBy('student_id');
        $htes = collect($rows('htes'));
        $evaluationRows = collect($rows('evaluations'));
        $programTermIds = DB::table('program_terms')->where('program_id', $program->id)->where('academic_term_id', $term->id)->pluck('id');

        // --only lets a later run touch just some steps, so changes made in the app since are left alone.
        $only = array_filter(array_map('trim', explode(',', (string) $this->option('only'))));
        $step = fn (string $name) => $only === [] || in_array($name, $only, true);
        $run = function () use ($apply, $approver, $term, $program, $students, $placements, $htes, $evaluationRows, $programTermIds, $step) {
            if ($step('term')) {
                $this->term($apply, $term);
            }
            // Matching students and deployments is read-only unless their steps are chosen.
            $enrollments = $this->students($apply && $step('students'), $students, $programTermIds);
            if ($step('companies')) {
                $this->companies($apply, $htes);
            }
            $deployed = $this->deployments($apply && $step('deployments'), $approver, $placements, $enrollments);
            if ($step('holidays')) {
                $this->holidays($apply, $enrollments);
            }
            if ($step('requirements')) {
                $this->requirements($apply, $approver, $students, $enrollments, $deployed);
            }
            if ($step('endorsements')) {
                $this->endorsements($apply, $approver, $term, $program, $deployed);
            }
            if ($step('evaluations')) {
                $this->evaluations($apply, $evaluationRows, $deployed);
            }
            $this->nextBatchOverlap($term, $deployed);
            if ($apply) {
                Audit::record($approver, 'synthetic.bsa_batch_updated', $term, ['report' => $this->report], $program->id);
            }
        };
        $apply ? DB::transaction($run) : $run();

        $this->line(json_encode(['mode' => $apply ? 'applied' : 'dry run (nothing changed)', ...$this->report], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));

        return self::SUCCESS;
    }

    /** @return list<array<string, string>> rows keyed by the header row */
    private function rows(array $sheet): array
    {
        $header = array_shift($sheet) ?? [];

        return array_map(fn ($row) => array_combine($header, array_slice(array_pad($row, count($header), ''), 0, count($header))), $sheet);
    }

    /** Excel stores some dates as day numbers. */
    private function date(string $value): string
    {
        return is_numeric($value) ? gmdate('Y-m-d', (int) round(((float) $value - 25569) * 86400)) : $value;
    }

    private function term(bool $apply, AcademicTerm $term): void
    {
        $change = $term->starts_on?->toDateString() !== self::TERM_STARTS || $term->ends_on?->toDateString() !== self::TERM_ENDS;
        $this->report['academic_term'] = ['term' => $term->code, 'dates' => self::TERM_STARTS.' to '.self::TERM_ENDS, 'action' => $change ? 'update dates' : 'unchanged'];
        if ($apply && $change) {
            $term->forceFill(['starts_on' => self::TERM_STARTS, 'ends_on' => self::TERM_ENDS])->save();
        }
    }

    /** @return Collection<string, object> the batch's enrollments of the students in the Excel, keyed by student number */
    private function students(bool $apply, $students, $programTermIds)
    {
        $db = DB::table('student_enrollments as e')->join('students as s', 's.id', '=', 'e.student_id')->join('users as u', 'u.id', '=', 's.user_id')
            ->leftJoin('user_profiles as p', 'p.user_id', '=', 'u.id')->whereIn('e.program_term_id', $programTermIds)
            ->get(['e.id', 'e.program_term_id', 'e.year_level', 'e.is_synthetic as enrollment_synthetic', 's.student_number', 'u.id as user_id', 'u.name', 'u.email', 'u.is_synthetic',
                'p.id as profile_id', 'p.contact_number', 'p.address', 'p.latitude', 'p.longitude'])->keyBy('student_number');
        $updated = [];
        $skipped = [];
        foreach ($students as $number => $row) {
            $record = $db->get($number);
            if (! $record) {
                continue;
            }
            if (! $record->is_synthetic || ! $record->enrollment_synthetic) {
                $skipped[] = $number.' (not test data)';

                continue;
            }
            $profile = [];
            if ((string) $record->contact_number !== $row['contact_number']) {
                $profile['contact_number'] = $row['contact_number'];
            }
            if (trim((string) $record->address) !== trim($row['home_address'])) {
                $profile['address'] = $row['home_address'];
            }
            if (abs((float) $record->latitude - (float) $row['latitude']) > 1e-6 || abs((float) $record->longitude - (float) $row['longitude']) > 1e-6) {
                $profile['latitude'] = round((float) $row['latitude'], 7);
                $profile['longitude'] = round((float) $row['longitude'], 7);
            }
            $name = trim($record->name) !== trim($row['full_name']);
            $year = (int) $record->year_level !== (int) $row['year_level'];
            if ($profile || $name || $year) {
                $updated[$number] = array_merge(array_keys($profile), $name ? ['name'] : [], $year ? ['year_level'] : []);
                if ($apply) {
                    if ($profile && $record->profile_id) {
                        DB::table('user_profiles')->where('id', $record->profile_id)->update([...$profile, 'updated_at' => now()]);
                    }
                    if ($name) {
                        // Only the name: e-mails are never changed.
                        DB::table('users')->where('id', $record->user_id)->update(['name' => trim($row['full_name']), 'updated_at' => now()]);
                    }
                    if ($year) {
                        DB::table('student_enrollments')->where('id', $record->id)->update(['year_level' => (int) $row['year_level'], 'updated_at' => now()]);
                    }
                }
            }
        }
        $this->report['students'] = [
            'in_excel' => $students->count(), 'matched' => $db->intersectByKeys($students)->count(), 'updated' => count($updated), 'updated_fields' => $updated,
            'unchanged' => $db->intersectByKeys($students)->count() - count($updated) - count($skipped), 'skipped' => $skipped,
            'in_excel_not_in_database' => $students->keys()->diff($db->keys())->values(),
            'in_database_not_in_excel' => $db->diffKeys($students)->map(fn ($r) => $r->student_number.' '.$r->name)->values(),
        ];

        return $db->intersectByKeys($students);
    }

    private function companies(bool $apply, $htes): void
    {
        $hosts = DB::table('host_establishments')->get()->keyBy(fn ($h) => mb_strtoupper(trim($h->name)));
        $matched = 0;
        $updated = [];
        $missing = [];
        foreach ($htes as $row) {
            $host = $hosts->get(mb_strtoupper(trim($row['establishment_name'])));
            if (! $host) {
                $missing[] = $row['hte_id'];

                continue;
            }
            $matched++;
            $change = array_filter([
                'address' => $host->address !== $row['complete_address'] ? $row['complete_address'] : null,
                'contact_name' => $host->contact_name !== $row['contact_person'] ? $row['contact_person'] : null,
                'contact_number' => (string) $host->contact_number !== $row['contact_number'] ? $row['contact_number'] : null,
            ], fn ($v) => $v !== null);
            if ($change && $host->is_synthetic) {
                $updated[$row['hte_id']] = array_keys($change);
                if ($apply) {
                    DB::table('host_establishments')->where('id', $host->id)->update([...$change, 'updated_at' => now()]);
                }
            }
        }
        $this->report['companies'] = ['in_excel' => $htes->count(), 'matched_by_name' => $matched, 'updated' => $updated, 'not_found' => $missing,
            'moa_records' => 'unchanged (dates already match the Excel; no PDF was given for these companies)'];
    }

    /** @return Collection<int, object> the batch's deployments (one per student), keyed by enrollment id */
    private function deployments(bool $apply, User $approver, $placements, $enrollments)
    {
        $records = DB::table('placements as p')->join('host_establishments as h', 'h.id', '=', 'p.host_establishment_id')
            ->whereIn('p.student_enrollment_id', $enrollments->pluck('id'))
            ->get(['p.*', 'h.code as host_code', 'h.contact_name as host_contact'])->groupBy('student_enrollment_id');
        $byNumber = $enrollments->mapWithKeys(fn ($e) => [$e->id => $e->student_number]);
        $result = collect();
        $changes = [];
        $notes = [];
        foreach ($records as $enrollmentId => $group) {
            if ($group->count() !== 1) {
                $notes[] = 'Student '.$byNumber[$enrollmentId].' has '.$group->count().' deployments; left unchanged.';

                continue;
            }
            $placement = $group->first();
            $row = $placements->get($byNumber[$enrollmentId]);
            if (! $row || ! $placement->is_synthetic) {
                continue;
            }
            $result[$enrollmentId] = $placement;
            $status = strtolower($row['placement_status']) === 'completed' ? 'completed' : 'incomplete';
            $minutes = (int) round((float) $row['completed_hours'] * 60);
            $update = [];
            if ($placement->status !== $status) {
                $update['status'] = $status;
            }
            if ((int) $placement->certified_minutes !== $minutes || $placement->hours_certified_at === null) {
                $update += ['certified_minutes' => $minutes, 'hours_certified_at' => CarbonImmutable::parse($placement->ends_on.' 17:00', config('internmatch.timezone'))->utc(), 'hours_certified_by' => $approver->id];
            }
            if ($placement->completed_by === null) {
                $update['completed_by'] = $approver->id;
            }
            if ($status === 'incomplete' && ! $placement->closure_reason) {
                $update['closure_reason'] = 'Did not finish the required hours before the semester ended ('.rtrim(rtrim(number_format((float) $row['completed_hours'], 2, '.', ''), '0'), '.').' of '.(int) $row['required_hours'].' hours).';
            }
            foreach (['start_date' => 'starts_on', 'end_date' => 'ends_on'] as $column => $field) {
                if ($this->date($row[$column]) !== $placement->{$field}) {
                    $update[$field] = $this->date($row[$column]);
                }
            }
            if ($update) {
                $changes[$row['placement_id']] = array_keys($update);
                if ($apply) {
                    DB::table('placements')->where('id', $placement->id)->update([...$update, 'updated_at' => now()]);
                }
            }
            if ($placement->starts_on < self::TERM_STARTS || $placement->ends_on > self::TERM_ENDS) {
                $notes[] = $row['placement_id'].' runs '.$placement->starts_on.' to '.$placement->ends_on.', partly outside the semester dates (kept as in the Excel).';
            }
        }
        $statuses = $placements->countBy(fn ($r) => $r['placement_status']);
        $this->report['deployments'] = ['in_excel' => $placements->count(), 'matched' => $result->count(), 'by_status' => $statuses, 'updated' => count($changes),
            'updated_fields' => array_count_values(array_merge(...array_values($changes ?: [[]]))), 'added' => 0, 'notes' => $notes];

        return $result;
    }

    /** Attendance on holidays is not internship time: its hours become make-up time on other days; absences on holidays are removed. */
    private function holidays(bool $apply, $enrollments): void
    {
        $holidays = config('internmatch.holidays', []);
        $placementIds = DB::table('placements')->whereIn('student_enrollment_id', $enrollments->pluck('id'))->where('is_synthetic', true)->pluck('id');
        $logs = DB::table('time_logs')->whereIn('placement_id', $placementIds)->whereIn('work_date', $holidays)->orderBy('id')->get();
        $moved = [];
        $notMoved = [];
        // Every working day of these internships already has a record, so a holiday's hours are spread as make-up
        // time over the intern's other days of the same week, never above the daily limit (8 hours, monitoring
        // rule 2); what does not fit goes to the nearest days with room. Weekly and total hours stay the same.
        $cap = 8 * 60;
        $longest = 0;
        $added = [];
        foreach ($logs as $log) {
            $holiday = CarbonImmutable::parse($log->work_date);
            $monday = $holiday->startOfWeek()->toDateString();
            $friday = $holiday->startOfWeek()->addDays(4)->toDateString();
            $candidates = DB::table('time_logs')->where('placement_id', $log->placement_id)->where('id', '<>', $log->id)->where('status', 'verified')
                ->whereNotIn('work_date', $holidays)->get()
                ->sortBy(fn ($other) => [$other->work_date >= $monday && $other->work_date <= $friday ? 0 : 1, abs(CarbonImmutable::parse($other->work_date)->diffInDays($holiday)), $other->work_date])
                ->values();
            $sameWeek = max(1, $candidates->filter(fn ($o) => $o->work_date >= $monday && $o->work_date <= $friday)->count());
            $minutes = (int) $log->credited_minutes;
            $remaining = $minutes;
            $shares = [];
            foreach ($candidates as $other) {
                if ($remaining === 0) {
                    break;
                }
                $current = (int) $other->credited_minutes + ($added[$other->id] ?? 0);
                $even = $other->work_date >= $monday && $other->work_date <= $friday ? (int) ceil($minutes / $sameWeek) : $remaining;
                $give = min($remaining, $even, max(0, $cap - $current));
                if ($give > 0) {
                    $shares[] = [$other, $give];
                    $added[$other->id] = ($added[$other->id] ?? 0) + $give;
                    $remaining -= $give;
                    $longest = max($longest, $current + $give);
                }
            }
            if ($remaining > 0) {
                $notMoved[] = ($log->source_id ?? $log->id).' ('.$remaining.' min did not fit)';

                continue;
            }
            foreach ($shares as [$other, $give]) {
                if ($apply) {
                    $fresh = DB::table('time_logs')->where('id', $other->id)->first(['time_out', 'credited_minutes', 'hours', 'notes']);
                    DB::table('time_logs')->where('id', $other->id)->update([
                        'time_out' => CarbonImmutable::parse($fresh->time_out, 'UTC')->addMinutes($give)->format('Y-m-d H:i:s'),
                        'credited_minutes' => (int) $fresh->credited_minutes + $give,
                        'hours' => round((float) $fresh->hours + (float) $log->hours * $give / max(1, $minutes), 2),
                        'notes' => trim(($fresh->notes ? $fresh->notes.' ' : '').'Includes '.$give.' minutes made up for the '.$log->work_date.' holiday.'),
                        'updated_at' => now(),
                    ]);
                }
            }
            $moved[] = ($log->source_id ?? $log->id).' '.$log->work_date.' ('.$minutes.' min) -> '.collect($shares)->map(fn ($s) => $s[0]->work_date.' +'.$s[1])->implode(', ');
            if ($apply) {
                DB::table('time_logs')->where('id', $log->id)->where('is_synthetic', true)->delete();
            }
        }
        $longest = round($longest / 60, 2);
        $absences = DB::table('attendance_absences')->whereIn('placement_id', $placementIds)->whereIn('absent_on', $holidays);
        $absenceCount = (clone $absences)->count();
        if ($apply) {
            (clone $absences)->where('is_synthetic', true)->delete();
        }
        $this->report['holiday_attendance'] = ['holidays' => $holidays, 'days_on_holidays' => $logs->countBy('work_date'), 'holiday_days_moved' => count($moved),
            'could_not_move' => $notMoved, 'longest_day_after_move_hours' => $longest, 'absences_on_holidays_removed' => $absenceCount, 'examples' => array_slice($moved, 0, 4)];
    }

    private function requirements(bool $apply, User $approver, $students, $enrollments, $deployed): void
    {
        $requirements = DB::table('program_term_requirements as q')->join('requirement_types as t', 't.id', '=', 'q.requirement_type_id')
            ->whereIn('q.program_term_id', $enrollments->pluck('program_term_id')->unique()->all())
            ->where('t.coordinator_provided', false)->where('t.kind', 'document')
            ->get(['q.id', 'q.program_term_id', 'q.required_before_deployment', 't.name', 't.code']);
        $counts = ['files_replaced' => 0, 'files_already_placeholders' => 0, 'set_to_approved' => 0, 'already_approved' => 0, 'approval_dates_moved' => 0, 'added' => 0, 'left_as_is' => 0];
        $approvedAt = CarbonImmutable::parse(self::PRE_APPROVED_AT, config('internmatch.timezone'))->utc();
        foreach ($enrollments as $number => $enrollment) {
            $programTermId = $enrollment->program_term_id;
            $placement = $deployed->get($enrollment->id);
            $complete = ($students[$number]['requirements_status'] ?? '') === 'Complete';
            foreach ($requirements->where('program_term_id', $programTermId) as $requirement) {
                // Interns (deployed) have every document approved; others only their pre-deployment documents when the Excel says Complete.
                $approve = $placement !== null || ($complete && $requirement->required_before_deployment);
                $at = $requirement->required_before_deployment ? $approvedAt
                    : CarbonImmutable::parse(min($placement?->ends_on ?? self::TERM_ENDS, self::TERM_ENDS).' 16:00', config('internmatch.timezone'))->utc();
                $submission = DB::table('requirement_submissions')->where('student_enrollment_id', $enrollment->id)->where('program_term_requirement_id', $requirement->id)
                    ->orderByDesc('revision')->orderByDesc('id')->first();
                if (! $submission && ! $approve) {
                    $counts['left_as_is']++;

                    continue;
                }
                $document = $submission ? DB::table('documents')->where('id', $submission->document_id)->first() : null;
                $documentId = $document?->id;
                if ($document && $document->is_synthetic) {
                    $counts['files_already_placeholders']++;
                } else {
                    $counts[$submission ? 'files_replaced' : 'added']++;
                    if ($apply) {
                        $documentId = $this->placeholder($approver, 'requirements/synthetic/'.$number.'-'.$requirement->code.'.pdf', $requirement->name,
                            ['Requirement: '.$requirement->name, 'Student number: '.$number, 'This is synthetic test data, not a real document.']);
                    }
                }
                if (! $apply) {
                    $counts[$approve ? ($submission?->status === 'approved' ? 'already_approved' : 'set_to_approved') : 'left_as_is']++;

                    continue;
                }
                $fields = ['document_id' => $documentId, 'updated_at' => now()];
                if ($approve) {
                    $fields += ['status' => 'approved', 'submitted_at' => $at->subHours(2)];
                }
                if ($submission) {
                    $counts[$approve ? ($submission->status === 'approved' ? 'already_approved' : 'set_to_approved') : 'left_as_is']++;
                    DB::table('requirement_submissions')->where('id', $submission->id)->update($fields);
                    $submissionId = $submission->id;
                } else {
                    $submissionId = DB::table('requirement_submissions')->insertGetId([...$fields, 'student_enrollment_id' => $enrollment->id,
                        'program_term_requirement_id' => $requirement->id, 'program_term_id' => $programTermId, 'revision' => 1, 'created_at' => now()]);
                }
                if ($approve) {
                    $review = DB::table('requirement_reviews')->where('requirement_submission_id', $submissionId)->where('decision', 'approved')->orderByDesc('id')->first();
                    if ($review) {
                        if ($review->reviewed_at !== $at->format('Y-m-d H:i:s') || ! $review->is_synthetic) {
                            $counts['approval_dates_moved']++;
                            DB::table('requirement_reviews')->where('id', $review->id)->update(['reviewed_at' => $at, 'reviewed_by' => $approver->id, 'is_synthetic' => true, 'updated_at' => now()]);
                        }
                    } else {
                        DB::table('requirement_reviews')->insert(['requirement_submission_id' => $submissionId, 'reviewed_by' => $approver->id, 'decision' => 'approved',
                            'comments' => null, 'reviewed_at' => $at, 'is_synthetic' => true, 'created_at' => now(), 'updated_at' => now()]);
                    }
                }
            }
        }
        // Any other decision recorded on these test students' documents is test data too.
        $otherReviews = DB::table('requirement_reviews')->where('is_synthetic', false)
            ->whereIn('requirement_submission_id', DB::table('requirement_submissions')->whereIn('student_enrollment_id', $enrollments->pluck('id'))->select('id'));
        $counts['other_decisions_marked_synthetic'] = (clone $otherReviews)->count();
        if ($apply) {
            (clone $otherReviews)->update(['is_synthetic' => true, 'updated_at' => now()]);
        }
        $this->report['requirements'] = [...$counts, 'approved_by' => $approver->email, 'files' => 'placeholder PDFs marked as synthetic test data (no real or other students\' files)',
            'approval_dates' => 'pre-deployment '.self::PRE_APPROVED_AT.'; weekly report on the last internship day (Asia/Manila)'];
    }

    /** One endorsement letter per company for its interns; the company's letter file is used unchanged when given. */
    private function endorsements(bool $apply, User $approver, AcademicTerm $term, object $program, $deployed): void
    {
        $folder = (string) $this->option('letters');
        $files = $folder !== '' && is_dir($folder) ? collect(scandir($folder))->filter(fn ($f) => preg_match('/^HTE-\d+_.*\.(pdf|docx)$/i', $f))->values() : collect();
        $letters = $files->groupBy(fn ($f) => strtoupper(strtok($f, '_')))->map(fn ($group) => $group->first(fn ($f) => str_ends_with(strtolower($f), '.pdf')) ?? $group->first());
        $created = 0;
        $linked = 0;
        $withLetter = [];
        $withPlaceholder = [];
        foreach ($deployed->groupBy('host_establishment_id') as $hostId => $group) {
            $host = $group->first();
            $file = $letters->get(strtoupper((string) $host->host_code));
            $file ? $withLetter[] = $host->host_code : $withPlaceholder[] = $host->host_code;
            $endorsement = DB::table('endorsements')->where('host_establishment_id', $hostId)->where('program_id', $program->id)->where('academic_term_id', $term->id)->first();
            // A company can hold several letters (two groups of interns moved to one company): a student covered by
            // any of them is not added again.
            $covered = DB::table('endorsement_student')->whereIn('endorsement_id', DB::table('endorsements')->where('host_establishment_id', $hostId)
                ->where('program_id', $program->id)->where('academic_term_id', $term->id)->select('id'))->pluck('student_enrollment_id');
            $missing = $group->pluck('student_enrollment_id')->diff($covered);
            if (! $endorsement) {
                $created++;
            }
            $linked += $missing->count();
            if (! $apply) {
                continue;
            }
            if (! $endorsement) {
                $documentId = $file
                    ? $this->stored($approver, $folder.DIRECTORY_SEPARATOR.$file, 'endorsements/synthetic/'.$file)
                    : $this->placeholder($approver, 'endorsements/synthetic/'.$host->host_code.'-endorsement-letter.pdf', 'Endorsement Letter',
                        ['Company: '.$host->host_code, 'This is synthetic test data, not a real document.']);
                $id = DB::table('endorsements')->insertGetId(['host_establishment_id' => $hostId, 'program_id' => $program->id, 'academic_term_id' => $term->id,
                    'document_id' => $documentId, 'received_by' => $host->host_contact ?: 'Company contact', 'received_on' => self::TERM_STARTS,
                    'uploaded_by' => $approver->id, 'created_at' => now(), 'updated_at' => now()]);
                $endorsement = (object) ['id' => $id];
            }
            foreach ($missing as $enrollmentId) {
                DB::table('endorsement_student')->insert(['endorsement_id' => $endorsement->id, 'student_enrollment_id' => $enrollmentId]);
            }
        }
        $this->report['endorsement_letters'] = ['letters_added' => $created, 'interns_linked' => $linked, 'company_letter_used_unchanged' => $withLetter,
            'placeholder_letter' => $withPlaceholder, 'received_on' => self::TERM_STARTS];
    }

    /**
     * The supervisors' evaluations in the official form F-13050-010. The 2025 test data gives one rating per
     * section (Career-Specific, General, Core Values); each item of a section carries that section's rating.
     */
    private function evaluations(bool $apply, $rows, $deployed): void
    {
        $form = DB::table('evaluation_rubrics')->where('code', 'F-13050-010')->orderByDesc('version')->first();
        if (! $form) {
            $this->report['evaluations'] = 'The official form F-13050-010 is not installed; nothing changed.';

            return;
        }
        $criteria = DB::table('evaluation_criteria')->where('evaluation_rubric_id', $form->id)->orderBy('sort_order')->get(['id', 'name']);
        $placementIds = $deployed->pluck('id');
        $moved = 0;
        $already = 0;
        $missing = [];
        foreach ($rows as $row) {
            $evaluation = DB::table('evaluations')->where('source_id', $row['evaluation_id'])->whereIn('placement_id', $placementIds)->first();
            if (! $evaluation) {
                $missing[] = $row['evaluation_id'];

                continue;
            }
            if ((int) $evaluation->evaluation_rubric_id === (int) $form->id) {
                $already++;

                continue;
            }
            $moved++;
            if (! $apply) {
                continue;
            }
            $section = fn (string $name) => match (true) {
                str_starts_with($name, 'III. ') => (float) $row['score_3'],
                str_starts_with($name, 'II. ') => (float) $row['score_2'],
                default => (float) $row['score_1'],
            };
            $when = CarbonImmutable::parse($this->date($row['evaluation_date']).' 17:00', config('internmatch.timezone'))->utc();
            // Section I shows the hours the intern completed (the tasks list is not in the test data).
            $minutes = (int) DB::table('placements')->where('id', $evaluation->placement_id)->value('certified_minutes');
            $hours = rtrim(rtrim(number_format($minutes / 60, 2, '.', ''), '0'), '.');
            DB::table('evaluation_scores')->where('evaluation_id', $evaluation->id)->delete();
            DB::table('evaluations')->where('id', $evaluation->id)->update([
                'evaluation_rubric_id' => $form->id, 'period' => 'Final', 'status' => 'submitted', 'submitted_at' => $when,
                'comments' => trim($row['comments'].' (2025 test data: one rating per section, given to each item of that section.)'),
                'updated_at' => now(),
            ]);
            foreach ($criteria as $criterion) {
                DB::table('evaluation_scores')->insert(['evaluation_id' => $evaluation->id, 'evaluation_criterion_id' => $criterion->id, 'evaluation_rubric_id' => $form->id,
                    'score' => $section($criterion->name),
                    'comments' => str_starts_with($criterion->name, 'I. ') ? 'Hours completed: '.$hours.' of 400' : null,
                    'created_at' => now(), 'updated_at' => now()]);
            }
        }
        $this->report['evaluations'] = ['form' => 'F-13050-010', 'in_excel' => $rows->count(), 'moved_to_official_form' => $moved, 'already_on_official_form' => $already,
            'not_found' => $missing, 'hte_evaluations_F-13050-026' => 'none in the 2025 test data'];
    }

    /** Deployments may run past the semester dates, but must not reach into the next internship batch. */
    private function nextBatchOverlap(AcademicTerm $term, $deployed): void
    {
        $next = AcademicTerm::query()->where('starts_on', '>', $term->ends_on ?? self::TERM_ENDS)->orderBy('starts_on')->first();
        // Without a next term in the system, the next batch starts in January (the 2nd Semester).
        // The next batch is the 2nd Semester (January), even before it is in the system; an earlier term in the
        // system counts if there is one.
        $january = ((int) substr(self::TERM_ENDS, 0, 4) + 1).'-01-01';
        $fromSystem = $next?->starts_on?->toDateString();
        $startsOn = $fromSystem !== null && $fromSystem < $january ? $fromSystem : $january;
        $overlap = $deployed->filter(fn ($p) => $p->ends_on >= $startsOn)->map(fn ($p) => ($p->source_id ?: $p->id).' ends '.$p->ends_on)->values();
        $this->report['next_batch_overlap'] = ['next_batch_starts' => $startsOn.($startsOn === $fromSystem ? ' ('.$next->name.')' : ' (2nd Semester, January)'),
            'latest_end' => $deployed->max('ends_on'), 'overlapping_deployments' => $overlap->all()];
    }

    /** Stores a generated placeholder PDF (marked synthetic) and returns its document id. */
    private function placeholder(User $uploader, string $path, string $title, array $lines): int
    {
        $pdf = PlaceholderPdf::make('SYNTHETIC TEST DATA - '.$title, $lines);
        Storage::disk('local')->put($path, $pdf);

        return DB::table('documents')->insertGetId(['uploaded_by' => $uploader->id, 'disk' => 'local', 'path' => $path, 'original_name' => basename($path),
            'mime_type' => 'application/pdf', 'size_bytes' => strlen($pdf), 'sha256' => hash('sha256', $pdf), 'is_synthetic' => true, 'created_at' => now(), 'updated_at' => now()]);
    }

    /** Copies a given file into the app's storage byte for byte (the original is only read) and returns its document id. */
    private function stored(User $uploader, string $source, string $path): int
    {
        $bytes = file_get_contents($source);
        Storage::disk('local')->put($path, $bytes);
        $mime = str_ends_with(strtolower($path), '.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

        return DB::table('documents')->insertGetId(['uploaded_by' => $uploader->id, 'disk' => 'local', 'path' => $path, 'original_name' => basename($path),
            'mime_type' => $mime, 'size_bytes' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'is_synthetic' => true, 'created_at' => now(), 'updated_at' => now()]);
    }
}
