<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\RotationAssignment;
use App\Models\RotationPlatoon;
use App\Models\RotationStation;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Services\Audit;
use App\Services\EarlierHours;
use App\Services\HoursPlan;
use App\Services\Rotation;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use PhpOffice\PhpSpreadsheet\IOFactory;
use PhpOffice\PhpSpreadsheet\Shared\Date as ExcelDate;

/**
 * Station rotation per batch (BSCRIM): platoons, stations, the weekly schedule and each intern's platoon,
 * plus the batch's hours and duty settings (all programs).
 */
class RotationController extends Controller
{
    /** Internship progress → Station rotation card. */
    public function index(Request $request)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Coordinator, Role::Admin], true), 403);
        $terms = $this->terms($request);
        if ($terms->isEmpty()) {
            return response()->json(['applies' => false]);
        }
        $request->validate(['program_term_id' => ['nullable', 'integer']]);
        $term = $terms->firstWhere('id', (int) $request->input('program_term_id'))
            ?? $terms->first(fn ($t) => $t->academicTerm?->is_active) ?? $terms->first();

        return response()->json(['applies' => true,
            'terms' => $terms->map(fn ($t) => ['id' => $t->id, 'label' => $this->label($t), 'is_synthetic' => (bool) $t->is_synthetic])->values(),
            'station_names' => config('internmatch.rotation.station_names', []), 'station_locations' => config('internmatch.rotation.station_locations', []),
            ...$this->payload($request, $term)]);
    }

    /** Builds the weeks from the 5-step modal (or checks an edited grid) without saving anything. */
    public function preview(Request $request, ProgramTerm $programTerm)
    {
        $this->authorizeTerm($request, $programTerm);
        $data = $this->validated($request, true);
        $settings = HoursPlan::settings($programTerm);
        $codes = array_column($data['stations'], 'code');
        $weeks = $data['weeks'] ?? Rotation::generate($codes, $data['platoons'], $data['starts'] ?? [],
            CarbonImmutable::parse($data['starts_on']), (int) $data['week_count'], (int) ($data['first_cycle'] ?? 1));

        return response()->json(['weeks' => $this->decorate($settings, $codes, $weeks), 'issues' => Rotation::validate($settings, $codes, $data['platoons'], $weeks)]);
    }

    /** Reads a schedule from Excel: first column the week's Monday, one column per platoon, cells are station codes. Nothing is saved. */
    public function import(Request $request, ProgramTerm $programTerm)
    {
        $this->authorizeTerm($request, $programTerm);
        $request->validate(['file' => ['required', 'file', 'max:5120', 'mimes:xlsx,xls,csv'], 'stations' => ['required', 'json']]);
        $stations = array_values(array_filter(array_map(fn ($s) => strtoupper(trim((string) ($s['code'] ?? ''))), (array) json_decode($request->input('stations'), true))));
        try {
            $rows = IOFactory::load($request->file('file')->getRealPath())->getActiveSheet()->toArray(null, true, false, false);
        } catch (\Throwable) {
            throw ValidationException::withMessages(['file' => 'The file could not be read. Save it as .xlsx or .csv and try again.']);
        }
        $rows = array_values(array_filter($rows, fn ($r) => collect($r)->filter(fn ($v) => filled($v))->isNotEmpty()));
        $header = array_map(fn ($v) => trim((string) $v), $rows[0] ?? []);
        $columns = [];
        foreach (array_slice($header, 1, null, true) as $i => $name) {
            if ($name !== '' && ! in_array(strtoupper($name), ['VACANT', 'CYCLE'], true)) {
                $columns[$i] = strtoupper($name);
            }
        }
        $cycleColumn = array_search('CYCLE', array_map('strtoupper', $header), true);
        if ($columns === [] || count($rows) < 2) {
            throw ValidationException::withMessages(['file' => 'Row 1 must list the platoons (Week, ALPHA, BRAVO, ...) and each row below one week.']);
        }
        $weeks = [];
        foreach (array_slice($rows, 1) as $n => $row) {
            $date = $this->date($row[0] ?? null);
            if (! $date) {
                throw ValidationException::withMessages(['file' => 'Row '.($n + 2).': the first cell must be the week\'s Monday as a date (for example 2026-10-26).']);
            }
            $cells = [];
            foreach ($columns as $i => $platoon) {
                $cells[$platoon] = filled($row[$i] ?? null) ? strtoupper(trim((string) $row[$i])) : null;
            }
            $weeks[] = ['week_starts_on' => $date, 'cycle' => $cycleColumn !== false && (int) ($row[$cycleColumn] ?? 0) > 0 ? (int) $row[$cycleColumn] : 1 + intdiv($n, max(1, count($stations))), 'cells' => $cells];
        }
        $settings = HoursPlan::settings($programTerm);
        $platoons = array_values($columns);

        return response()->json(['platoons' => $platoons, 'weeks' => $this->decorate($settings, $stations, $weeks), 'issues' => Rotation::validate($settings, $stations, $platoons, $weeks)]);
    }

    /** Saves the schedule: "replace" starts over, "append" adds cycles after the last week. Problems are reported, never fixed. */
    public function save(Request $request, ProgramTerm $programTerm)
    {
        $user = $this->authorizeTerm($request, $programTerm);
        $data = $this->validated($request, false);
        $mode = $request->validate(['mode' => ['required', Rule::in(['replace', 'append'])]])['mode'];
        $settings = HoursPlan::settings($programTerm);
        $codes = array_column($data['stations'], 'code');
        $existing = $mode === 'append' ? RotationAssignment::where('program_term_id', $programTerm->id)->with('platoon', 'station')->get()
            ->groupBy(fn ($a) => $a->week_starts_on->toDateString())->map(fn ($g, $date) => ['week_starts_on' => $date, 'cycle' => $g->first()->cycle,
                'cells' => $g->mapWithKeys(fn ($a) => [$a->platoon->name => $a->station->code])->all()])->values()->all() : [];
        if ($mode === 'append' && $existing !== [] && min(array_column($data['weeks'], 'week_starts_on')) <= max(array_column($existing, 'week_starts_on'))) {
            throw ValidationException::withMessages(['weeks' => ['New weeks must start after the last saved week ('.max(array_column($existing, 'week_starts_on')).').']]);
        }
        $issues = Rotation::validate($settings, $codes, $data['platoons'], [...$existing, ...$data['weeks']]);
        if ($issues !== []) {
            throw ValidationException::withMessages(['weeks' => $issues]);
        }
        $removed = RotationPlatoon::where('program_term_id', $programTerm->id)->whereNotIn('name', $data['platoons'])->withCount('members')->get();
        if ($busy = $removed->firstWhere('members_count', '>', 0)) {
            throw ValidationException::withMessages(['platoons' => [$busy->name.' still has '.$busy->members_count.' members. Move them to another platoon first.']]);
        }
        DB::transaction(function () use ($user, $programTerm, $data, $mode, $removed) {
            if ($mode === 'replace') {
                RotationAssignment::where('program_term_id', $programTerm->id)->delete();
            }
            $removed->each->delete();
            RotationStation::where('program_term_id', $programTerm->id)->whereNotIn('code', array_column($data['stations'], 'code'))
                ->whereDoesntHave('assignments')->delete();
            $stations = collect($data['stations'])->values()->mapWithKeys(fn ($s, $i) => [$s['code'] => RotationStation::updateOrCreate(
                ['program_term_id' => $programTerm->id, 'code' => $s['code']],
                ['name' => $s['name'] ?? null, 'note' => $s['note'] ?? null, 'locations' => $this->locations($s), 'sort' => $i])->id]);
            $platoons = collect($data['platoons'])->values()->mapWithKeys(fn ($name, $i) => [$name => RotationPlatoon::updateOrCreate(
                ['program_term_id' => $programTerm->id, 'name' => $name], ['sort' => $i])->id]);
            foreach ($data['weeks'] as $week) {
                foreach ($week['cells'] as $platoon => $code) {
                    RotationAssignment::create(['program_term_id' => $programTerm->id, 'cycle' => $week['cycle'], 'week_starts_on' => $week['week_starts_on'],
                        'rotation_platoon_id' => $platoons[$platoon], 'rotation_station_id' => $stations[$code]]);
                }
            }
            Audit::record($user, 'rotation.saved', $programTerm, ['mode' => $mode, 'weeks' => count($data['weeks']), 'platoons' => count($data['platoons']), 'stations' => count($data['stations'])], $programTerm->program_id);
        });

        return response()->json($this->payload($request, $programTerm));
    }

    /** Deletes the weekly schedule. Stations, platoons and who is in which platoon stay. */
    public function destroy(Request $request, ProgramTerm $programTerm)
    {
        $user = $this->authorizeTerm($request, $programTerm);
        DB::transaction(function () use ($user, $programTerm) {
            $count = RotationAssignment::where('program_term_id', $programTerm->id)->delete();
            Audit::record($user, 'rotation.deleted', $programTerm, ['assignments' => $count], $programTerm->program_id);
        });

        return response()->json($this->payload($request, $programTerm));
    }

    /** Platoon members: which platoon each intern belongs to, and the intern's sex (for the jail dormitories). */
    public function members(Request $request, ProgramTerm $programTerm)
    {
        $user = $this->authorizeTerm($request, $programTerm);
        $data = $request->validate([
            'members' => ['required', 'array', 'max:500'],
            'members.*.enrollment_id' => ['required', 'integer', 'distinct'],
            'members.*.platoon_id' => ['nullable', 'integer', Rule::exists('rotation_platoons', 'id')->where('program_term_id', $programTerm->id)],
            'members.*.sex' => ['nullable', Rule::in(['male', 'female'])],
        ]);
        $enrollments = StudentEnrollment::where('program_term_id', $programTerm->id)->with('student')->whereIn('id', array_column($data['members'], 'enrollment_id'))->get()->keyBy('id');
        abort_if($enrollments->count() !== count($data['members']), 422, 'Some students are not in this batch.');
        DB::transaction(function () use ($user, $programTerm, $data, $enrollments) {
            $changed = 0;
            foreach ($data['members'] as $row) {
                $enrollment = $enrollments[$row['enrollment_id']];
                $enrollment->forceFill(['rotation_platoon_id' => $row['platoon_id'] ?? null]);
                $enrollment->student->forceFill(['sex' => $row['sex'] ?? null]);
                $changed += (int) ($enrollment->isDirty() || $enrollment->student->isDirty());
                $enrollment->save();
                $enrollment->student->save();
            }
            Audit::record($user, 'rotation.members_updated', $programTerm, ['changed' => $changed], $programTerm->program_id);
        });

        return response()->json($this->payload($request, $programTerm));
    }

    /** Monitoring settings → Hours and duty (every program). UM Training and class info only where rotation applies. */
    public function schedule(Request $request, ProgramTerm $programTerm)
    {
        $user = $this->authorizeTerm($request, $programTerm, false);
        $rotation = Rotation::appliesTo($programTerm->program);
        $data = $request->validate([
            'hours_per_day' => ['nullable', 'numeric', 'min:1', 'max:12'],
            'duty_days' => ['required', 'array', 'min:1', 'max:7'], 'duty_days.*' => ['integer', 'between:1,7', 'distinct'],
            'duty_start' => ['nullable', 'date_format:H:i'], 'duty_end' => ['nullable', 'date_format:H:i', 'after:duty_start'],
            'starts_on' => ['nullable', 'date_format:Y-m-d'], 'ends_on' => ['nullable', 'date_format:Y-m-d', 'after:starts_on'],
            'holidays' => ['present', 'array', 'max:60'], 'holidays.*' => ['date_format:Y-m-d', 'distinct'],
            'um_training' => ['nullable', 'array'],
            'um_training.starts_on' => ['required_with:um_training', 'date_format:Y-m-d'],
            'um_training.ends_on' => ['required_with:um_training', 'date_format:Y-m-d', 'after_or_equal:um_training.starts_on'],
            'um_training.counts' => ['required_with:um_training', 'boolean'],
            'um_training.required_hours' => ['nullable', 'numeric', 'min:1', 'max:2000'],
            'class_name' => ['nullable', 'string', 'max:60'],
            'class_code' => ['nullable', 'string', 'regex:/^CL \d{2}-\d{2}$/'],
        ], ['class_code.regex' => 'Write the class code as CL YY-NN, for example CL 26-01.']);
        if (! $rotation) {
            unset($data['um_training'], $data['class_name'], $data['class_code']);
        }
        $data['duty_days'] = array_values(array_map('intval', $data['duty_days']));
        sort($data['duty_days']);
        $features = $programTerm->program_features ?? [];
        $features['schedule'] = array_filter($data, fn ($v) => $v !== null);
        DB::transaction(function () use ($user, $programTerm, $features) {
            $programTerm->forceFill(['program_features' => $features])->save();
            Audit::record($user, 'program_schedule.configured', $programTerm, $features['schedule'], $programTerm->program_id);
        });

        return response()->json(['data' => HoursPlan::settings($programTerm->refresh())]);
    }

    private function authorizeTerm(Request $request, ProgramTerm $programTerm, bool $rotation = true)
    {
        $user = $request->user();
        abort_unless(($user->role === Role::Admin && $user->hasPermission(Permission::ManageAcademicRecords))
            || ($user->role === Role::Coordinator && $user->programs()->where('programs.id', $programTerm->program_id)->exists()), 403);
        abort_if($rotation && ! Rotation::appliesTo($programTerm->program), 422, 'Station rotation is not used by this program.');

        return $user;
    }

    private function validated(Request $request, bool $preview): array
    {
        $request->merge([
            'stations' => collect((array) $request->input('stations', []))->map(fn ($s) => [...(array) $s, 'code' => strtoupper(trim((string) ($s['code'] ?? '')))])->all(),
            'platoons' => array_map(fn ($p) => strtoupper(trim((string) $p)), (array) $request->input('platoons', [])),
        ]);
        $data = $request->validate([
            'stations' => ['required', 'array', 'min:1', 'max:20'],
            'stations.*.code' => ['required', 'string', 'max:20', 'regex:/^[A-Z0-9-]+$/', 'distinct'],
            'stations.*.name' => ['nullable', 'string', 'max:150'],
            'stations.*.note' => ['nullable', 'string', 'max:150'],
            'stations.*.locations' => ['nullable', 'array'],
            'stations.*.locations.male' => ['nullable', 'string', 'max:150'],
            'stations.*.locations.female' => ['nullable', 'string', 'max:150'],
            'platoons' => ['required', 'array', 'min:1', 'max:20'], 'platoons.*' => ['required', 'string', 'max:40', 'distinct'],
            'weeks' => [$preview ? 'nullable' : 'required', 'array', 'max:60'],
            'weeks.*.week_starts_on' => ['required', 'date_format:Y-m-d'],
            'weeks.*.cycle' => ['required', 'integer', 'min:1', 'max:20'],
            'weeks.*.cells' => ['required', 'array'],
            'starts_on' => ['required_without:weeks', 'nullable', 'date_format:Y-m-d'],
            'week_count' => ['required_without:weeks', 'nullable', 'integer', 'min:1', 'max:60'],
            'first_cycle' => ['nullable', 'integer', 'min:1', 'max:20'],
            'starts' => ['nullable', 'array'],
        ], ['stations.*.code.regex' => 'Station codes use letters and numbers only, for example TCJ.']);
        if (isset($data['weeks'])) {
            $data['weeks'] = array_map(fn ($w) => [...$w, 'cells' => collect($w['cells'])->mapWithKeys(fn ($code, $p) => [strtoupper(trim((string) $p)) => filled($code) ? strtoupper(trim((string) $code)) : null])
                ->only($data['platoons'])->all()], $data['weeks']);
        }
        if (isset($data['starts'])) {
            $data['starts'] = collect($data['starts'])->mapWithKeys(fn ($code, $p) => [strtoupper(trim((string) $p)) => strtoupper(trim((string) $code))])->all();
        }

        return $data;
    }

    private function locations(array $station): ?array
    {
        $male = trim((string) ($station['locations']['male'] ?? ''));
        $female = trim((string) ($station['locations']['female'] ?? ''));

        return $male !== '' && $female !== '' ? ['male' => $male, 'female' => $female] : null;
    }

    private function decorate(array $settings, array $codes, array $weeks): array
    {
        $today = CarbonImmutable::now(config('internmatch.timezone'))->startOfDay();

        return array_map(function ($week) use ($settings, $codes, $today) {
            $monday = CarbonImmutable::parse($week['week_starts_on']);

            return [...$week, 'label' => Rotation::weekLabel($settings, $monday), 'current' => $today->betweenIncluded($monday, $monday->addDays(6)),
                'vacant' => array_values(array_diff($codes, array_filter(array_values($week['cells']))))];
        }, $weeks);
    }

    private function payload(Request $request, ProgramTerm $term): array
    {
        $term->loadMissing('program', 'academicTerm');
        $settings = HoursPlan::settings($term);
        $stations = RotationStation::where('program_term_id', $term->id)->orderBy('sort')->get();
        $platoons = RotationPlatoon::where('program_term_id', $term->id)->orderBy('sort')->get();
        $weeks = RotationAssignment::where('program_term_id', $term->id)->with('platoon:id,name', 'station:id,code')->orderBy('week_starts_on')->get()
            ->groupBy(fn ($a) => $a->week_starts_on->toDateString())
            ->map(fn ($g, $date) => ['week_starts_on' => $date, 'cycle' => $g->first()->cycle, 'cells' => $g->mapWithKeys(fn ($a) => [$a->platoon->name => $a->station->code])->all()])
            ->values()->all();
        $students = SyntheticData::hide($request, StudentEnrollment::where('program_term_id', $term->id), 'student_enrollments.is_synthetic')
            ->with(['student.user' => fn ($q) => $q->withTrashed()])->get();
        // Certified minutes per intern in one query (UM Training left out when the batch says it does not count).
        $minutes = TimeLog::query()->join('placements', 'placements.id', '=', 'time_logs.placement_id')
            ->whereIn('placements.student_enrollment_id', $students->pluck('id'))->where('time_logs.status', 'verified')
            ->when($settings['um_training'] && ! $settings['um_training']['counts'], fn ($q) => $q->where(fn ($w) => $w
                ->whereDate('time_logs.work_date', '<', $settings['um_training']['starts_on'])->orWhereDate('time_logs.work_date', '>', $settings['um_training']['ends_on'])))
            ->groupBy('placements.student_enrollment_id')->selectRaw('placements.student_enrollment_id as id, sum(time_logs.credited_minutes) as minutes')->pluck('minutes', 'id');
        // Hours from earlier semesters of the same practicum count too.
        foreach (EarlierHours::minutesForMany($students->modelKeys()) as $id => $before) {
            $minutes[$id] = (int) ($minutes[$id] ?? 0) + $before;
        }
        $zone = config('internmatch.timezone');
        $today = CarbonImmutable::now($zone)->startOfDay();
        $starts = ($settings['starts_on'] ?? $term->academicTerm?->starts_on?->toDateString());
        $ends = ($settings['ends_on'] ?? $term->academicTerm?->ends_on?->toDateString());
        $plan = fn (int $m, string $who) => HoursPlan::evaluate($settings, $term->program->required_ojt_hours, $m,
            $starts ? CarbonImmutable::parse($starts, $zone) : null, $ends ? CarbonImmutable::parse($ends, $zone) : null, $today, $who);

        return [
            'term' => ['id' => $term->id, 'label' => $this->label($term), 'program' => $term->program->code, 'required_hours' => $term->program->required_ojt_hours,
                'class_name' => $settings['class_name'], 'class_code' => $settings['class_code'], 'settings' => $settings,
                'can_edit' => $request->user()->role === Role::Coordinator || $request->user()->hasPermission(Permission::ManageAcademicRecords)],
            'stations' => $stations->map(fn ($s) => $s->only('id', 'code', 'name', 'note', 'locations'))->values(),
            'platoons' => $platoons->map(function ($p) use ($students, $minutes, $plan) {
                $members = $students->where('rotation_platoon_id', $p->id);
                $average = $members->isEmpty() ? 0 : (int) round($members->avg(fn ($e) => (int) ($minutes[$e->id] ?? 0)));

                return ['id' => $p->id, 'name' => $p->name, 'members' => $members->count(), 'plan' => $members->isEmpty() ? null : $plan($average, $p->name)];
            })->values(),
            'weeks' => $this->decorate($settings, $stations->pluck('code')->all(), $weeks),
            'students' => $students->map(fn ($e) => ['enrollment_id' => $e->id, 'name' => $e->student->user?->name ?? 'Archived student account',
                'student_number' => $e->student->student_number, 'sex' => $e->student->sex, 'platoon_id' => $e->rotation_platoon_id,
                'is_synthetic' => (bool) $e->is_synthetic, 'plan' => $plan((int) ($minutes[$e->id] ?? 0), $e->student->user?->name ?? 'This intern')])
                ->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values(),
        ];
    }

    private function terms(Request $request)
    {
        $user = $request->user();
        $programs = ($user->role === Role::Admin ? Program::query() : $user->programs())->where('is_active', true)->get(['programs.id', 'programs.code'])
            ->filter(fn ($p) => Rotation::appliesTo($p))->pluck('id');

        return SyntheticData::hide($request, ProgramTerm::query()->whereIn('program_id', $programs), 'program_terms.is_synthetic')
            ->with('program', 'academicTerm')->get()->sortByDesc(fn ($t) => $t->academicTerm?->starts_on?->toDateString())->values();
    }

    private function label(ProgramTerm $term): string
    {
        return $term->program->code.' · '.($term->academicTerm ? AcademicCalendar::label($term->academicTerm) : 'Batch '.$term->id);
    }

    private function date(mixed $value): ?string
    {
        if (is_numeric($value)) {
            return CarbonImmutable::instance(ExcelDate::excelToDateTimeObject((float) $value))->toDateString();
        }
        try {
            return filled($value) ? CarbonImmutable::parse(trim((string) $value))->toDateString() : null;
        } catch (\Throwable) {
            return null;
        }
    }
}
