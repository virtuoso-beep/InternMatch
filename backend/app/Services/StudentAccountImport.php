<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\ProgramTerm;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

/** Student-only import. Never creates or modifies placement-side records. */
class StudentAccountImport
{
    public static function inspect(User $actor, array $input): array
    {
        $program = CoordinatorExcelImport::authorize($actor, (int) $input['program_id']);
        $term = AcademicTerm::findOrFail($input['academic_term_id']);
        // Test data and real data are separate worlds: only the world being imported into is read, so a test student
        // and a real student may share a Student ID or e-mail, and neither is ever matched or changed by the other.
        $test = self::testWorld($term);
        // Students can be added to any semester, old or current (no year limit); only archived semesters are closed.
        abort_if($term->archived_at !== null, 422, 'This semester is archived. Choose another semester.');
        $rows = [];
        $ids = [];
        $emails = [];
        foreach ($input['rows'] as $i => $raw) {
            $row = array_map(fn ($v) => is_string($v) ? trim($v) : $v, $raw);
            $row['source'] ??= 'Row '.($i + 1);
            if ($row['skip'] ?? false) {
                $rows[] = ['row' => $row, 'errors' => [], 'warnings' => [], 'matched' => [], 'action' => 'skipped'];

                continue;
            }
            // A name column next to separate Middle/Last Name columns but no First Name: the first name is what is left of
            // it after taking out the middle and last name ("Patricia Mae" or "Patricia Mae Larica Abrenica" -> "Patricia Mae").
            if (blank($row['first_name'] ?? null) && filled($row['name'] ?? null) && filled($row['last_name'] ?? null)) {
                $first = ' '.preg_replace('/\s+/u', ' ', trim((string) $row['name'])).' ';
                foreach (array_filter([$row['last_name'] ?? null, $row['middle_name'] ?? null], 'filled') as $part) {
                    $first = preg_replace('/\s'.preg_quote(trim((string) $part), '/').'(?=\s)/iu', '', $first);
                }
                if (trim($first) !== '') {
                    $row['first_name'] = trim($first);
                }
            }
            $parts = array_intersect_key($row, array_flip(['first_name', 'middle_name', 'last_name']));
            // A full-name column is used only when the separate name columns are all empty. A row with some parts
            // filled must have both First and Last Name (a "name" built from those parts at the check is not enough).
            if (filled($row['name'] ?? null) && ! array_filter($parts, fn ($v) => filled($v))) {
                $parts = [];
            }
            if (array_filter($parts, fn ($v) => filled($v))) {
                $row['name'] = implode(' ', array_filter([$row['first_name'] ?? '', $row['middle_name'] ?? '', $row['last_name'] ?? ''], fn ($v) => filled($v)));
            }
            $rules = ['student_id' => ['required', 'string', 'regex:/^[0-9]{6}$/'], 'name' => 'required|string|max:255',
                'first_name' => 'nullable|string|max:100', 'middle_name' => 'nullable|string|max:100', 'last_name' => 'nullable|string|max:100',
                'email' => 'nullable|email|max:255', 'year_level' => 'required|integer|min:1|max:99',
                'enrolled_on' => 'nullable|date_format:Y-m-d', 'student_address' => 'nullable|string|max:255'];
            $errors = Validator::make($row, $rules, [
                'student_id.required' => 'Student ID is missing.',
                'student_id.regex' => 'Student ID must be exactly 6 digits (for example 001234; format the column as Text in Excel).',
                'name.required' => 'First Name and Last Name are missing.',
                'year_level.required' => 'Year Level is missing.',
                'year_level.integer' => 'Year Level must be a number from 1 to 10.',
                'year_level.min' => 'Year Level must be 1 or higher.',
                'year_level.max' => 'Year Level must be a number from 1 up.',
                'email.email' => 'E-mail address is not valid.',
            ])->errors()->all();
            if ($parts && empty($row['first_name']) && empty($row['last_name'])) {
                $errors[] = 'First Name and Last Name are missing.';
            } elseif ($parts && empty($row['first_name'])) {
                $errors[] = 'First Name is missing.';
            } elseif ($parts && empty($row['last_name'])) {
                $errors[] = 'Last Name is missing.';
            }
            foreach ($row as $v) {
                if (is_string($v) && str_contains($v, '[Formula:')) {
                    $errors[] = 'Replace formula cells with confirmed values.';
                }
            }
            if (filled($row['program'] ?? null) && ! self::programMatches($row['program'], $program)) {
                $errors[] = "Program is \"{$row['program']}\", but you are importing into {$program->code} ({$program->name}).";
            }
            if (filled($row['academic_term'] ?? null) && ! self::termMatches($row['academic_term'], $term)) {
                $errors[] = 'Academic Term is "'.$row['academic_term'].'", but you chose '.AcademicCalendar::label($term).'. Choose that term, or import it separately.';
            }
            $matched = [];
            $warnings = [];
            $action = 'new_account';
            $student = Student::with(['user' => fn ($q) => $q->withTrashed()])->where('student_number', $row['student_id'] ?? '')->where('is_synthetic', $test)->first();
            $enrollment = null;
            if ($student) {
                $matched['student_id'] = $student->id;
                $action = 'existing_account';
                $user = $student->user;
                if (! $user || $user->trashed() || $user->role !== Role::Student) {
                    $errors[] = 'Student account is unavailable. Administrator review is required.';
                }
                if ($actor->role !== Role::Admin && $student->enrollments()->whereHas('programTerm', fn ($q) => $q->whereNotIn('program_id', $actor->programs()->where('is_active', true)->select('programs.id')))->exists()) {
                    $errors[] = 'Student has records outside your assigned active programs. Administrator review is required.';
                }
                foreach (['name', 'email'] as $field) {
                    if ($user && filled($row[$field] ?? null) && CoordinatorExcelImport::norm($row[$field]) !== CoordinatorExcelImport::norm((string) $user->$field)
                        && ! ($field === 'name' && CoordinatorExcelImport::sameName($row[$field], (string) $user->name))) {
                        $errors[] = "Existing {$field} conflicts. Correct the source or request an identity review; import cannot overwrite identity.";
                    }
                }
                $enrollment = $student->enrollments()->whereHas('programTerm', fn ($q) => $q->where('program_id', $program->id)->where('academic_term_id', $term->id))->first();
                if ($enrollment) {
                    $matched['enrollment_id'] = $enrollment->id;
                    $action = 'duplicate';
                    if ($enrollment->status->value === 'enrolled' && ($enrollment->year_level === null || ($enrollment->enrolled_on === null && filled($row['enrolled_on'] ?? null)))) {
                        $action = 'update_enrollment';
                    }
                    if (($enrollment->year_level !== null && (int) ($row['year_level'] ?? 0) !== $enrollment->year_level) || (filled($row['enrolled_on'] ?? null) && $row['enrolled_on'] !== $enrollment->enrolled_on?->toDateString())) {
                        $warnings[] = 'Existing enrollment details and status are preserved. Use enrollment management for corrections.';
                    }
                }
            } elseif (filled($row['email'] ?? null)) {
                $user = User::withTrashed()->where('email', $row['email'])->where('is_synthetic', $test)->first();
                if ($user) {
                    if ($user->trashed() || $user->role !== Role::Student || $user->student || CoordinatorExcelImport::norm($user->name) !== CoordinatorExcelImport::norm($row['name'] ?? '')) {
                        $errors[] = 'Email belongs to another or unavailable identity. Administrator review is required.';
                    } else {
                        $matched['user_id'] = $user->id;
                        $action = 'existing_account';
                    }
                }
            }
            // Spec §17A-B: every new account is activated by an emailed link, so an e-mail address is required.
            if (! $student && ! isset($matched['user_id']) && ! filled($row['email'] ?? null)) {
                $errors[] = 'E-mail is missing. New students need one: the link to set their password is sent there.';
            }
            if (! $enrollment && ! $program->required_ojt_hours) {
                $errors[] = 'Confirm program OJT hours before creating enrollments.';
            }
            $id = $row['student_id'] ?? '';
            $identity = [CoordinatorExcelImport::norm($row['name'] ?? ''), CoordinatorExcelImport::norm($row['email'] ?? ''), (string) ($row['year_level'] ?? ''), (string) ($row['enrolled_on'] ?? '')];
            if (isset($ids[$id])) {
                if ($ids[$id]['identity'] !== $identity) {
                    $errors[] = 'Repeated Student ID has conflicting details.';
                    $rows[$ids[$id]['index']]['errors'][] = 'Repeated Student ID has conflicting details.';
                } else {
                    $action = 'duplicate';
                }
            } else {
                $ids[$id] = ['identity' => $identity, 'index' => $i];
            }
            if (filled($row['email'] ?? null)) {
                $email = strtolower($row['email']);
                if (isset($emails[$email]) && $emails[$email]['id'] !== $id) {
                    $errors[] = 'Email is shared by different Student IDs.';
                    $rows[$emails[$email]['index']]['errors'][] = 'Email is shared by different Student IDs.';
                } else {
                    $emails[$email] = ['id' => $id, 'index' => $i];
                }
            }
            $rows[] = ['row' => $row, 'errors' => $errors, 'warnings' => $warnings, 'matched' => $matched, 'action' => $action];
        }
        $counts = ['new_accounts' => 0, 'existing_accounts' => 0, 'enrollments_to_create' => 0, 'enrollments_to_update' => 0, 'duplicates' => 0, 'invalid' => 0];
        foreach ($rows as $r) {
            if ($r['errors']) {
                $counts['invalid']++;

                continue;
            }
            if ($r['action'] === 'skipped') {
                continue;
            }
            if ($r['action'] === 'duplicate') {
                $counts['duplicates']++;
                if (isset($r['matched']['student_id']) || isset($r['matched']['user_id'])) {
                    $counts['existing_accounts']++;
                }

                continue;
            }
            $counts[$r['action'] === 'new_account' ? 'new_accounts' : 'existing_accounts']++;
            if ($r['action'] === 'update_enrollment') {
                $counts['enrollments_to_update']++;
            }
            if (! isset($r['matched']['enrollment_id'])) {
                $counts['enrollments_to_create']++;
            }
        }

        return ['program_id' => $program->id, 'academic_term_id' => $term->id, 'rows' => $rows, 'counts' => $counts];
    }

    /**
     * Program and term comparison that ignores case, spacing and dash style, so "AY 2025-2026 First Semester"
     * typed in Excel matches the stored "AY 2025–2026 First Semester" (en dash).
     */
    /** "BSA", "BS Accountancy", "Bachelor of Science in Accountancy" all mean the program BSA. */
    public static function programMatches(string $value, $program): bool
    {
        $short = fn (string $v) => preg_replace('/^bachelor of science in /', 'bs ', self::key($v));

        return in_array($short($value), [$short($program->code), $short($program->name)], true);
    }

    /**
     * The term written any usual way: its code or name, "AY 2026-2027 1st Semester", "First Semester 2026-2027",
     * "AY 2026–2027 · 1st Semester (Aug – Dec 18, 2026)". The academic year (when written) and the semester must match.
     */
    public static function termMatches(string $value, AcademicTerm $term): bool
    {
        $text = self::key($value);
        if (in_array($text, [self::key((string) $term->code), self::key((string) $term->name), self::key(AcademicCalendar::label($term)),
            self::key(AcademicCalendar::label($term, true))], true)) {
            return true;
        }
        $semester = fn (string $v) => match (true) {
            (bool) preg_match('/\b(first|1st)\b/', $v) => 1, (bool) preg_match('/\b(second|2nd)\b/', $v) => 2,
            (bool) preg_match('/\bsummer\b/', $v) => 3, default => 0,
        };
        $years = fn (string $v) => preg_match('/(20\d\d)\s*-\s*(20\d\d)/', $v, $m) ? $m[1].'-'.$m[2] : null;
        $want = $semester(self::key((string) $term->name));
        if ($want === 0 || $semester($text) !== $want) {
            return false;
        }
        $written = $years($text);

        return $written === null || $written === $years(self::key((string) $term->academic_year));
    }

    public static function key(string $value): string
    {
        $value = preg_replace('/[\x{2010}-\x{2015}\x{2212}]/u', '-', $value);

        return preg_replace('/\s*-\s*/', '-', CoordinatorExcelImport::norm($value));
    }

    /** Test world: saving with the Test data switch on (or as a test account). The semester must be of the same world. */
    public static function testWorld(AcademicTerm $term): bool
    {
        // Test students go only into test semesters, real students only into real semesters.
        SyntheticData::ensureSameEnvironment($term);

        return SyntheticData::savingAsTest();
    }

    public static function save(User $actor, array $preview, array $entry, array &$credentials): string
    {
        $r = $entry['row'];
        $m = $entry['matched'];
        $program = CoordinatorExcelImport::authorize($actor, $preview['program_id']);
        $student = isset($m['student_id']) ? Student::findOrFail($m['student_id']) : null;
        $created = false;
        $test = self::testWorld(AcademicTerm::findOrFail($preview['academic_term_id']));
        if (! $student) {
            $user = isset($m['user_id']) ? User::findOrFail($m['user_id']) : null;
            if (! $user) {
                // Spec §17A-B: no usable password. The account stays pending until the student opens the
                // one-time activation link, sets their own password and acknowledges the privacy notice.
                // Nobody knows this password, so one hash serves the whole import (hashing takes 0.2 s each).
                static $unusable;
                $unusable ??= Hash::make(Str::random(64));
                $user = new User(['name' => $r['name'], 'email' => strtolower($r['email']), 'password' => $unusable]);
                $user->forceFill(['role' => Role::Student, 'status' => AccountStatus::Pending, 'must_change_password' => false, 'is_synthetic' => $test])->save();
                $credentials[] = ['student_id' => $r['student_id'], 'activate_user_id' => $user->id];
            }
            $student = (new Student(['user_id' => $user->id, 'student_number' => $r['student_id']]))->forceFill(['is_synthetic' => $test]);
            $student->save();
            $user->profile()->firstOrCreate([], ['address' => $r['student_address'] ?? null]);
            $created = true;
        }
        $pt = ProgramTerm::firstOrCreate(['program_id' => $program->id, 'academic_term_id' => $preview['academic_term_id']], ['required_minutes' => $program->required_ojt_hours * 60]);
        abort_if(! $pt->wasRecentlyCreated && $pt->is_active === false, 422, 'This batch is turned off. Turn it on in Add student, Manage semesters first.');
        $enrollment = StudentEnrollment::firstOrCreate(['student_id' => $student->id, 'program_term_id' => $pt->id], [
            'year_level' => $r['year_level'], 'required_minutes' => $program->required_ojt_hours * 60, 'status' => 'enrolled', 'enrolled_on' => filled($r['enrolled_on'] ?? null) ? $r['enrolled_on'] : now()->toDateString()]);
        // Students imported into a TEST term are test data too (only records created by this import), so the
        // Test data switch hides them with the rest of the test semester.
        if ($enrollment->wasRecentlyCreated && DB::table('academic_terms')->where('id', $preview['academic_term_id'])->where('is_synthetic', true)->exists()) {
            DB::table('student_enrollments')->where('id', $enrollment->id)->update(['is_synthetic' => true]);
            if ($created) {
                DB::table('students')->where('id', $student->id)->update(['is_synthetic' => true]);
                DB::table('users')->where('id', $student->user_id)->where('role', 'student')->update(['is_synthetic' => true]);
            }
        }
        $updated = false;
        if ($enrollment->wasRecentlyCreated) {
            ProgramRequirementTemplates::apply($pt);
        } elseif ($enrollment->status->value === 'enrolled') {
            // Only fill missing enrollment facts; historical values and statuses are immutable here.
            if ($enrollment->year_level === null) {
                $enrollment->year_level = $r['year_level'];
            }
            if ($enrollment->enrolled_on === null && filled($r['enrolled_on'] ?? null)) {
                $enrollment->enrolled_on = $r['enrolled_on'];
            }
            $updated = $enrollment->isDirty();
            if ($updated) {
                $enrollment->save();
            }
        }

        return $created ? 'successful' : ($enrollment->wasRecentlyCreated || $updated ? 'updated' : 'skipped');
    }
}
