<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\User;
use App\Services\Audit;
use App\Services\ProgramRequirementTemplates;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Semesters & batches (coordinator and admin): one table of the semesters of the environment being worked in
 * (Test data switch on = test semesters, off = real ones), each with its batches (a program in that semester).
 * Add, edit, turn on/off. Nothing is deleted, and student records and their semester stay as they are.
 */
class SemesterController extends Controller
{
    private const SEMESTERS = ['1st' => 'First Semester', '2nd' => 'Second Semester', 'Summer' => 'Summer'];

    public function index(Request $request)
    {
        $programs = $this->programs($request->user());
        $test = SyntheticData::testView($request);
        $terms = AcademicTerm::query()->where('is_synthetic', $test)->whereNull('archived_at')->orderByDesc('academic_year')->orderByDesc('starts_on')->get();
        $batches = ProgramTerm::query()->whereIn('academic_term_id', $terms->modelKeys())->whereIn('program_id', $programs->modelKeys())
            ->withCount(['enrollments as students' => fn ($q) => $q->where('is_synthetic', $test)])->get()->groupBy('academic_term_id');
        $today = AcademicCalendar::today();

        return response()->json([
            'programs' => $programs->map(fn (Program $p) => $p->only(['id', 'code', 'name']))->values(),
            'data' => $terms->map(fn (AcademicTerm $t) => [
                'id' => $t->id,
                'academic_year' => $t->academic_year,
                'semester' => self::semesterOf($t),
                'label' => AcademicCalendar::label($t),
                'starts_on' => $t->starts_on?->toDateString(),
                'ends_on' => $t->ends_on?->toDateString(),
                'is_active' => (bool) $t->is_active,
                'ended' => $t->ends_on !== null && $t->ends_on->toDateString() < $today,
                'dates_approximate' => (bool) $t->dates_approximate,
                'batches' => ($batches->get($t->id) ?? collect())->map(fn (ProgramTerm $b) => [
                    'id' => $b->id, 'program_id' => $b->program_id, 'program_code' => $programs->firstWhere('id', $b->program_id)?->code,
                    'is_active' => (bool) $b->is_active, 'students' => (int) $b->students,
                ])->sortBy('program_code')->values(),
            ])->values(),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request)
    {
        $programs = $this->programs($request->user());
        $data = $this->validated($request);
        $data['program_ids'] = array_values(array_intersect(array_map('intval', (array) $request->input('program_ids', [])), $programs->modelKeys()));
        $test = SyntheticData::savingAsTest();
        $data = self::withDates($data);
        $this->assertNoDuplicate($data, $test);
        $term = DB::transaction(function () use ($request, $data, $test) {
            $term = new AcademicTerm(['code' => $this->code($data, $test), 'academic_year' => $data['academic_year'], 'name' => self::SEMESTERS[$data['semester']],
                'starts_on' => $data['starts_on'], 'ends_on' => $data['ends_on']]);
            // Open unless it is already over (a past semester added for older records starts closed).
            $term->forceFill(['is_synthetic' => $test, 'dates_approximate' => $data['dates_approximate'],
                'is_active' => $data['ends_on'] >= AcademicCalendar::today()])->save();
            foreach ($data['program_ids'] as $programId) {
                $this->makeBatch($term, Program::findOrFail($programId));
            }
            Audit::record($request->user(), 'academic_term.created', $term, $data);

            return $term;
        });

        return response()->json(['data' => ['id' => $term->id, 'label' => AcademicCalendar::label($term)]], 201);
    }

    public function update(Request $request, int $semester)
    {
        $this->programs($request->user());
        $term = AcademicTerm::query()->whereNull('archived_at')->findOrFail($semester);
        SyntheticData::ensureSameEnvironment($term);
        $data = self::withDates($this->validated($request, true));
        $this->assertNoDuplicate($data, (bool) $term->is_synthetic, $term->id);
        if (($data['is_active'] ?? false) && $data['ends_on'] < AcademicCalendar::today()) {
            throw ValidationException::withMessages(['is_active' => 'This semester has already ended. Change the end date first to turn it on.']);
        }
        DB::transaction(function () use ($request, $term, $data) {
            $before = $term->only(['academic_year', 'name', 'starts_on', 'ends_on', 'is_active']);
            // The name is kept when the semester itself is unchanged (older names carry tags like "(Real history)").
            $name = self::semesterOf($term) === $data['semester'] ? $term->name : self::SEMESTERS[$data['semester']];
            $term->forceFill(['academic_year' => $data['academic_year'], 'name' => $name, 'starts_on' => $data['starts_on'],
                'ends_on' => $data['ends_on'], 'dates_approximate' => $data['dates_approximate'], 'is_active' => (bool) ($data['is_active'] ?? $term->is_active)])->save();
            Audit::record($request->user(), 'academic_term.updated', $term, ['before' => $before, 'after' => $term->only(array_keys($before))]);
        });

        return response()->json(['data' => ['id' => $term->id, 'label' => AcademicCalendar::label($term->fresh())]]);
    }

    public function storeBatch(Request $request, int $semester)
    {
        $programs = $this->programs($request->user());
        $term = AcademicTerm::query()->whereNull('archived_at')->findOrFail($semester);
        SyntheticData::ensureSameEnvironment($term);
        $programId = (int) $request->validate(['program_id' => ['required', 'integer']])['program_id'];
        $program = $programs->firstWhere('id', $programId) ?? abort(403, 'You can add batches only for your own programs.');
        if (ProgramTerm::where('program_id', $program->id)->where('academic_term_id', $term->id)->exists()) {
            throw ValidationException::withMessages(['program_id' => $program->code.' already has a batch in this semester.']);
        }
        $batch = DB::transaction(function () use ($request, $term, $program) {
            $batch = $this->makeBatch($term, $program);
            Audit::record($request->user(), 'program_term.created', $batch, ['academic_term_id' => $term->id], $program->id);

            return $batch;
        });

        return response()->json(['data' => ['id' => $batch->id]], 201);
    }

    public function updateBatch(Request $request, int $batch)
    {
        $programs = $this->programs($request->user());
        $record = ProgramTerm::query()->whereIn('program_id', $programs->modelKeys())->findOrFail($batch);
        SyntheticData::ensureSameEnvironment($record->academic_term_id);
        $active = (bool) $request->validate(['is_active' => ['required', 'boolean']])['is_active'];
        $record->forceFill(['is_active' => $active])->save();
        Audit::record($request->user(), $active ? 'program_term.activated' : 'program_term.deactivated', $record, ['is_active' => $active], $record->program_id);

        return response()->json(['data' => ['id' => $record->id, 'is_active' => $active]]);
    }

    /**
     * Dates are optional. A date left empty gets the usual months of that semester, marked approximate (shown as
     * months only, e.g. "Aug – Dec 2018") until exact dates are typed: 1st Aug–Dec, 2nd Jan–May, Summer Jun–Jul.
     */
    private static function withDates(array $data): array
    {
        [$from, $to] = array_map('intval', explode('-', $data['academic_year']));
        [$start, $end] = match ($data['semester']) {
            '1st' => ["{$from}-08-01", "{$from}-12-31"],
            '2nd' => ["{$to}-01-01", "{$to}-05-31"],
            default => ["{$to}-06-01", "{$to}-07-31"],
        };
        // Approximate (shown as months only) unless both dates were typed with their day.
        $data['dates_approximate'] = empty($data['starts_on']) || empty($data['ends_on']) || ! ($data['exact_days'] ?? true);
        $data['starts_on'] = $data['starts_on'] ?? null ?: $start;
        $data['ends_on'] = $data['ends_on'] ?? null ?: $end;
        if ($data['ends_on'] <= $data['starts_on']) {
            throw ValidationException::withMessages(['ends_on' => 'The end date must be after the start date.']);
        }

        return $data;
    }

    /** "1st", "2nd" or "Summer" from the semester name (older names like "AY 2025–2026 First Semester (Test data)" too). */
    public static function semesterOf(AcademicTerm $term): string
    {
        $name = (string) $term->name;

        return match (true) {
            (bool) preg_match('/\b(first|1st)\b/i', $name) => '1st',
            (bool) preg_match('/\b(second|2nd)\b/i', $name) => '2nd',
            (bool) preg_match('/\bsummer\b/i', $name) => 'Summer',
            default => $name,
        };
    }

    /** @return Collection<int, Program> the programs this person manages */
    private function programs(User $user): Collection
    {
        abort_unless(in_array($user->role, [Role::Coordinator, Role::Admin], true), 403);

        return ($user->role === Role::Admin ? Program::query() : $user->programs())->where('programs.is_active', true)
            ->orderByRaw(Program::DISPLAY_ORDER)->get();
    }

    private function validated(Request $request, bool $editing = false): array
    {
        $data = $request->validate([
            'academic_year' => ['required', 'string', 'regex:/^\d{4}-\d{4}$/'],
            'semester' => ['required', 'in:1st,2nd,Summer'],
            // Dates are optional: only the academic year and the semester are needed. Typed dates are checked.
            'starts_on' => ['nullable', 'date_format:Y-m-d'],
            'ends_on' => ['nullable', 'date_format:Y-m-d'],
            'is_active' => [$editing ? 'sometimes' : 'prohibited', 'boolean'],
            // false: a month and year were chosen without the day (the day is optional).
            'exact_days' => ['sometimes', 'boolean'],
            'program_ids' => [$editing ? 'prohibited' : 'sometimes', 'array'],
            'program_ids.*' => ['integer'],
        ], [
            'academic_year.regex' => 'Type the academic year like 2026-2027.',
        ]);
        if (! empty($data['starts_on']) && ! empty($data['ends_on']) && $data['ends_on'] <= $data['starts_on']) {
            throw ValidationException::withMessages(['ends_on' => 'The end date must be after the start date.']);
        }
        [$from, $to] = array_map('intval', explode('-', $data['academic_year']));
        if ($to !== $from + 1) {
            throw ValidationException::withMessages(['academic_year' => 'The second year must be the next year, like 2026-2027.']);
        }

        return $data;
    }

    private function assertNoDuplicate(array $data, bool $test, ?int $except = null): void
    {
        $same = AcademicTerm::query()->where('is_synthetic', $test)->whereNull('archived_at')->where('academic_year', $data['academic_year'])
            ->when($except, fn ($q) => $q->whereKeyNot($except))->get()
            ->first(fn (AcademicTerm $t) => self::semesterOf($t) === $data['semester']);
        if ($same) {
            throw ValidationException::withMessages(['semester' => 'AY '.str_replace('-', '–', $data['academic_year']).' · '.self::SEMESTERS[$data['semester']].' already exists.']);
        }
    }

    private function code(array $data, bool $test): string
    {
        $base = ($test ? 'SYN-' : '').'AY'.$data['academic_year'].'-'.['1st' => '1', '2nd' => '2', 'Summer' => 'S'][$data['semester']];
        $code = $base;
        while (AcademicTerm::where('code', $code)->exists()) {
            $code = $base.'-'.Str::lower(Str::random(4));
        }

        return $code;
    }

    private function makeBatch(AcademicTerm $term, Program $program): ProgramTerm
    {
        // A batch needs the program's practicum hours; say so instead of failing.
        if ((int) $program->required_ojt_hours <= 0) {
            throw ValidationException::withMessages(['program_id' => "Set the practicum hours of {$program->code} first (Programs), then add the batch."]);
        }
        $batch = new ProgramTerm(['program_id' => $program->id, 'academic_term_id' => $term->id, 'required_minutes' => (int) $program->required_ojt_hours * 60]);
        $batch->forceFill(['is_synthetic' => (bool) $term->is_synthetic])->save();
        ProgramRequirementTemplates::apply($batch);

        return $batch;
    }
}
