<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\User;
use App\Rules\PhilippinePhone;
use App\Support\AcademicCalendar;
use App\Support\PhoneNumber;
use App\Support\SyntheticData;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class HostManagement
{
    public static function create(User $actor, array $input): HostEstablishment
    {
        abort_unless($actor->status === AccountStatus::Active && in_array($actor->role, [Role::Admin, Role::Coordinator], true), 403);
        $data = self::validateHost($input);
        $capacity = self::validateCapacity($input);
        HostAccess::authorizePrograms($actor, array_column($capacity, 'program_id'));

        return DB::transaction(function () use ($actor, $data, $capacity) {
            // No code typed: the next free reference code (HTE-121 after HTE-120).
            if (blank($data['code'] ?? null)) {
                DB::table('host_establishments')->lockForUpdate()->count();
                $data['code'] = self::nextCode();
            }
            $host = HostEstablishment::create($data);
            self::saveCapacity($host, $capacity);
            Audit::record($actor, 'host.created', $host, ['fields' => array_keys($data)]);
            AutoOpenings::syncHost($host, $actor);

            return $host;
        });
    }

    public static function update(User $actor, HostEstablishment $host, array $input): HostEstablishment
    {
        return DB::transaction(function () use ($actor, $host, $input) {
            $record = HostAccess::query($actor)->lockForUpdate()->findOrFail($host->id);
            abort_if($record->archived_at !== null, 409, 'Restore the archived host before changing it.');
            $data = self::validateHost($input, $record);
            abort_if($actor->role === Role::Supervisor && (array_key_exists('is_active', $data) || array_key_exists('in_campus', $data) || array_key_exists('accepts_sex', $data)), 403);
            $record->update($data);
            Audit::record($actor, 'host.updated', $record, ['fields' => array_keys($data)]);
            // Name, description or active state show on the automatic openings.
            AutoOpenings::syncHost($record, $actor, false);

            return $record;
        });
    }

    public static function updateCapacity(User $actor, HostEstablishment $host, array $input): void
    {
        $capacity = self::validateCapacity($input);
        HostAccess::authorizePrograms($actor, array_column($capacity, 'program_id'));
        DB::transaction(function () use ($actor, $host, $capacity) {
            $record = HostAccess::query($actor)->lockForUpdate()->findOrFail($host->id);
            abort_if($record->archived_at !== null, 409, 'Restore the archived host before changing it.');
            self::saveCapacity($record, $capacity);
            Audit::record($actor, 'host.capacity_updated', $record, ['capacities' => $capacity]);
            AutoOpenings::syncHost($record, $actor);
        });
    }

    public static function capacities(User $actor, HostEstablishment $host): array
    {
        HostAccess::query($actor)->findOrFail($host->id);
        $query = DB::table('host_program_capacity')->where('host_establishment_id', $host->id);
        if ($actor->role === Role::Coordinator) {
            $query->whereIn('program_id', $actor->programs()->select('programs.id'));
        }

        // Semesters that were archived (not part of the schedule) are not listed.
        // Only the semesters of the environment being viewed (Test data switch).
        $rows = $query->whereNotIn('academic_term_id', DB::table('academic_terms')->whereNotNull('archived_at')->select('id'))
            ->whereIn('academic_term_id', DB::table('academic_terms')->where('is_synthetic', SyntheticData::testView(request()))->select('id'))
            ->get(['program_id', 'academic_term_id', 'capacity']);
        $programs = DB::table('programs')->whereIn('id', $rows->pluck('program_id'))->pluck('code', 'id');
        $terms = AcademicTerm::query()->whereIn('id', $rows->pluck('academic_term_id'))->get()->keyBy('id');

        // Readable names and the slots already taken (the same count the opportunity eligibility check uses).
        return $rows->map(function ($row) use ($host, $programs, $terms) {
            $term = $terms->get($row->academic_term_id);
            $used = Placement::query()->where('host_establishment_id', $host->id)
                ->whereIn('status', ['pending', 'approved', 'active', 'completed'])
                ->whereHas('studentEnrollment.programTerm', fn ($q) => $q->where('program_id', $row->program_id)->where('academic_term_id', $row->academic_term_id))
                ->count();

            return (array) $row + [
                'program_code' => $programs->get($row->program_id),
                'term_label' => $term ? AcademicCalendar::label($term, true) : null,
                'term_is_active' => (bool) $term?->is_active,
                'term_archived' => $term?->archived_at !== null,
                'used' => $used,
            ];
        })->sortByDesc(fn ($row) => [$row['term_is_active'], $row['academic_term_id']])->values()->all();
    }

    /**
     * The next host reference code: "HTE-" and the number after the highest one in use (HTE-120 and DAE-HTE-010
     * give HTE-121). Never a code that already exists.
     */
    public static function nextCode(): string
    {
        $highest = HostEstablishment::query()->pluck('code')
            ->map(fn ($code) => preg_match('/(?:^|-)HTE-(\d{1,4})$/i', (string) $code, $m) ? (int) $m[1] : 0)->max() ?? 0;
        do {
            $code = sprintf('HTE-%03d', ++$highest);
        } while (HostEstablishment::where('code', $code)->exists());

        return $code;
    }

    private static function validateHost(array $input, ?HostEstablishment $host = null): array
    {
        $required = $host ? 'sometimes' : 'required';
        if (array_key_exists('contact_number', $input)) {
            $input['contact_number'] = PhoneNumber::normalize($input['contact_number']);
        }

        return Validator::make($input, [
            'code' => [$host ? 'sometimes' : 'nullable', 'string', 'max:50', Rule::unique('host_establishments')->ignore($host?->id)],
            'name' => [$required, 'string', 'max:255'], 'address' => [$required, 'string', 'max:255'],
            'city' => [$required, 'string', 'max:255'], 'industry' => ['sometimes', 'nullable', 'string', 'max:255'],
            'description' => ['sometimes', 'nullable', 'string', 'max:10000'],
            'in_campus' => ['sometimes', 'boolean'],
            // Who the company accepts: empty = all students, or male / female students only.
            'accepts_sex' => ['sometimes', 'nullable', 'in:male,female'],
            'contact_name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'contact_email' => ['sometimes', 'nullable', 'email', 'max:255'],
            'contact_number' => ['sometimes', 'nullable', 'string', 'max:20', PhilippinePhone::any()],
            'latitude' => ['present_with:longitude', 'nullable', 'required_with:longitude', 'numeric', 'between:-90,90'],
            'longitude' => ['present_with:latitude', 'nullable', 'required_with:latitude', 'numeric', 'between:-180,180'],
            'is_active' => ['sometimes', 'boolean'],
        ])->validate();
    }

    private static function validateCapacity(array $input): array
    {
        $data = Validator::make($input, [
            'capacities' => ['required', 'array', 'min:1', 'max:100'],
            'capacities.*.program_id' => ['required', 'integer', 'exists:programs,id'],
            'capacities.*.academic_term_id' => ['required', 'integer', 'exists:academic_terms,id'],
            'capacities.*.capacity' => ['required', 'integer', 'min:0', 'max:100000'],
        ])->validate()['capacities'];
        $keys = array_map(fn ($row) => $row['program_id'].':'.$row['academic_term_id'], $data);
        if (count(array_unique($keys)) !== count($keys)) {
            throw ValidationException::withMessages(['capacities' => 'Each program and term may appear only once.']);
        }
        // Slots are set per semester: only for semesters of the environment being worked in.
        foreach (array_unique(array_column($data, 'academic_term_id')) as $termId) {
            SyntheticData::ensureSameEnvironment($termId);
        }

        return $data;
    }

    private static function saveCapacity(HostEstablishment $host, array $capacities): void
    {
        foreach ($capacities as $row) {
            $occupied = Placement::where('host_establishment_id', $host->id)->whereIn('status', ['pending', 'approved', 'active', 'completed'])
                ->whereHas('studentEnrollment.programTerm', fn ($query) => $query->where('program_id', $row['program_id'])->where('academic_term_id', $row['academic_term_id']))->count();
            if ($row['capacity'] < $occupied) {
                throw ValidationException::withMessages(['capacities' => 'Capacity cannot be reduced below recorded placements.']);
            }
            DB::table('host_program_capacity')->updateOrInsert([
                'host_establishment_id' => $host->id, 'program_id' => $row['program_id'], 'academic_term_id' => $row['academic_term_id'],
            ], ['capacity' => $row['capacity'], 'updated_at' => now()]);
        }
    }
}
