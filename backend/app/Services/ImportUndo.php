<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Schema;

/**
 * Undo an import made by mistake. While an import is saved, every record it creates is noted (track/stop). Undo
 * removes those records, newest first, but only the ones nothing else uses yet: a record another table points to
 * (a placement, a submitted document, time logs, an endorsement letter, a supervisor...) is kept and the reason is
 * reported. Student accounts are archived (not deleted), and only when the student never activated the account.
 * Records the import only updated, and records that existed before it, are never touched.
 */
class ImportUndo
{
    /** Models an import can create, with the tables that belong to them and go with them. */
    private const MODELS = [
        Placement::class => ['table' => 'placements', 'owned' => ['conversations'], 'label' => 'placement'],
        StudentEnrollment::class => ['table' => 'student_enrollments', 'owned' => ['conversations'], 'label' => 'enrollment'],
        Student::class => ['table' => 'students', 'owned' => [], 'label' => 'student record'],
        User::class => ['table' => 'users', 'owned' => [], 'label' => 'account'],
        Opportunity::class => ['table' => 'opportunities', 'owned' => ['opportunity_program', 'opportunity_competency'], 'label' => 'opportunity'],
        Moa::class => ['table' => 'moas', 'owned' => ['moa_program'], 'label' => 'agreement'],
        HostEstablishment::class => ['table' => 'host_establishments', 'owned' => ['host_program_capacity', 'import_host_program'], 'label' => 'company'],
    ];

    private static ?array $created = null;

    /** The event dispatcher the listener is on (a new app, e.g. in tests, needs it again). */
    private static ?\WeakReference $listening = null;

    /** Start noting the records created from now on (during one import). */
    public static function track(): void
    {
        self::$created = [];
        $dispatcher = Event::getFacadeRoot();
        if (self::$listening?->get() !== $dispatcher) {
            self::$listening = \WeakReference::create($dispatcher);
            foreach (array_keys(self::MODELS) as $class) {
                Event::listen('eloquent.created: '.$class, function (Model $model) use ($class) {
                    if (self::$created !== null) {
                        self::$created[] = [$class, (int) $model->getKey()];
                    }
                });
            }
        }
    }

    /** Stop noting and save what this import created. */
    public static function stop(string $importId): void
    {
        $rows = array_map(fn ($item) => ['excel_import_id' => $importId, 'model' => $item[0], 'record_id' => $item[1], 'created_at' => now()], self::$created ?? []);
        self::$created = null;
        foreach (array_chunk($rows, 500) as $chunk) {
            DB::table('excel_import_records')->insert($chunk);
        }
    }

    public static function forget(): void
    {
        self::$created = null;
    }

    /** @return array{removed: array<string,int>, kept: list<array{what: string, why: string}>} */
    public static function undo(string $importId): array
    {
        $records = DB::table('excel_import_records')->where('excel_import_id', $importId)->orderByDesc('id')->get(['model', 'record_id']);
        $removed = [];
        $kept = [];
        $gone = [];
        // Children first: placements, enrollments, students, accounts, opportunities, agreements, companies.
        foreach (array_keys(self::MODELS) as $class) {
            foreach ($records->where('model', $class) as $record) {
                $meta = self::MODELS[$class];
                $id = (int) $record->record_id;
                $row = DB::table($meta['table'])->where('id', $id)->first();
                if (! $row) {
                    continue; // already removed some other way
                }
                $name = self::describe($class, $row);
                if ($class === User::class) {
                    $why = self::accountInUse($id, $row, $gone);
                    if ($why) {
                        $kept[] = ['what' => $name, 'why' => $why];

                        continue;
                    }
                    DB::table('account_activations')->where('user_id', $id)->delete();
                    User::whereKey($id)->first()?->delete(); // archived (soft delete), not erased
                    $removed[$meta['label']] = ($removed[$meta['label']] ?? 0) + 1;

                    continue;
                }
                $uses = self::usedBy($meta['table'], $id, $meta['owned'], $gone);
                if ($uses) {
                    $kept[] = ['what' => $name, 'why' => 'Already used ('.implode(', ', $uses).').'];

                    continue;
                }
                DB::transaction(function () use ($meta, $id) {
                    foreach ($meta['owned'] as $table) {
                        if (Schema::hasTable($table)) {
                            DB::table($table)->where(self::column($table, $meta['table']), $id)->delete();
                        }
                    }
                    DB::table($meta['table'])->where('id', $id)->delete();
                });
                $gone[$meta['table']][] = $id;
                $removed[$meta['label']] = ($removed[$meta['label']] ?? 0) + 1;
            }
        }

        return ['removed' => $removed, 'kept' => $kept];
    }

    /** Other tables that point to this record (its own tables and records removed by this undo do not count). */
    private static function usedBy(string $table, int $id, array $owned, array $gone): array
    {
        $refs = DB::table('information_schema.key_column_usage')->where('table_schema', DB::raw('DATABASE()'))
            ->where('referenced_table_name', $table)->where('referenced_column_name', 'id')->get(['table_name as t', 'column_name as c']);
        $uses = [];
        foreach ($refs as $ref) {
            if (in_array($ref->t, $owned, true)) {
                // The chat the system opened by itself goes too, unless someone already wrote in it.
                if ($ref->t === 'conversations' && DB::table('chat_messages')
                    ->whereIn('conversation_id', DB::table('conversations')->where($ref->c, $id)->select('id'))->exists()) {
                    $uses[] = 'chat messages';
                }

                continue;
            }
            $query = DB::table($ref->t)->where($ref->c, $id);
            if (isset($gone[$ref->t])) {
                $query->whereNotIn('id', $gone[$ref->t]);
            }
            if ($query->exists()) {
                $uses[] = str_replace('_', ' ', $ref->t);
            }
        }

        return array_values(array_unique($uses));
    }

    private static function accountInUse(int $id, object $row, array $gone): ?string
    {
        if ($row->status !== AccountStatus::Pending->value) {
            return 'The student already activated this account.';
        }
        $students = DB::table('students')->where('user_id', $id)->pluck('id')->all();
        if (array_diff($students, $gone['students'] ?? [])) {
            return 'The student record is still in use.';
        }

        return null;
    }

    private static function column(string $owned, string $table): string
    {
        return match ($table) {
            'host_establishments' => 'host_establishment_id',
            'opportunities' => 'opportunity_id',
            'moas' => 'moa_id',
            default => rtrim($table, 's').'_id',
        };
    }

    private static function describe(string $class, object $row): string
    {
        return match ($class) {
            User::class => 'Account of '.$row->name,
            Student::class => 'Student '.$row->student_number,
            StudentEnrollment::class => 'Enrollment #'.$row->id,
            HostEstablishment::class => 'Company '.$row->name,
            Moa::class => 'Agreement '.$row->reference_number,
            Opportunity::class => 'Opportunity '.$row->title,
            default => 'Record #'.$row->id,
        };
    }
}
