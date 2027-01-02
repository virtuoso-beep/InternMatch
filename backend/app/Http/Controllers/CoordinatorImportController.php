<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Jobs\SendImportActivationLink;
use App\Models\AcademicTerm;
use App\Models\Opportunity;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\Student;
use App\Models\User;
use App\Services\AccountActivation;
use App\Services\Audit;
use App\Services\CoordinatorExcelImport;
use App\Services\CoordinatorWorkbook;
use App\Services\HostAccess;
use App\Services\ImportUndo;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

class CoordinatorImportController extends Controller
{
    /** The Excel template of each import: the column headings the import recognises, and how to fill them. */
    private const TEMPLATES = [
        'student' => ['Students', ['Student ID', 'First Name', 'Middle Name', 'Last Name', 'Program', 'Academic Term', 'Year Level', 'Email'],
            ['Student ID: 6 digits (format the column as Text).', 'Program: the code (BSA) or the name (BS Accountancy).',
                'Academic Term: for example AY 2026-2027 1st Semester (or leave it empty; you choose the term when importing).', 'Year Level: a number from 1 to 10.', 'Email: required for new students; the link to set their password is sent there.']],
        'host' => ['Host establishments', ['HTE ID', 'HTE Name', 'HTE Address', 'City', 'Latitude', 'Longitude', 'Program', 'Internship Capacity'],
            ['HTE ID: your own code for the company (optional).', 'HTE Name and HTE Address are required.', 'Latitude and Longitude: optional, for the map.',
                'Internship Capacity: how many interns of the program the company takes this term.']],
        'opportunity' => ['Opportunities', ['HTE ID', 'HTE Name', 'HTE Address', 'City', 'Program', 'Opportunity Title', 'Tasks', 'Available Slots', 'Start Date', 'End Date'],
            ['HTE Name: the company (it must already be in the system, or be added in the same file).', 'Opportunity Title, Tasks and Available Slots are required.',
                'Start Date and End Date: optional, as dates.']],
        'agreement' => ['Agreements', ['HTE ID', 'HTE Name', 'HTE Address', 'City', 'Program', 'Reference Number', 'Effective Date', 'Expiry Date', 'Notes'],
            ['HTE Name: the company the agreement is with.', 'Reference Number, Effective Date and Expiry Date are required.', 'Upload the signed PDF afterwards on the agreement.']],
    ];

    public function template(Request $request, string $module = 'student')
    {
        $this->authorizeCoordinator($request);
        abort_unless(isset(self::TEMPLATES[$module]), 404);
        [$title, $headers, $help] = self::TEMPLATES[$module];
        $book = new Spreadsheet;
        $sheet = $book->getActiveSheet();
        $sheet->setTitle($title);
        $sheet->fromArray([$headers]);
        $last = chr(ord('A') + count($headers) - 1);
        if ($module === 'student') {
            $sheet->getStyle('A2:A1001')->getNumberFormat()->setFormatCode('@');
        }
        $sheet->getStyle("A1:{$last}1")->getFont()->setBold(true);
        foreach (range('A', $last) as $column) {
            $sheet->getColumnDimension($column)->setAutoSize(true);
        }
        $sheet->freezePane('A2');
        $guide = $book->createSheet();
        $guide->setTitle('How to fill');
        $guide->fromArray(array_map(fn ($line) => [$line], array_merge(['Fill one row per record on the first sheet. Keep the headings as they are.'], $help)));
        $guide->getColumnDimension('A')->setWidth(110);
        $book->setActiveSheetIndex(0);
        $name = 'InternMatch-'.str_replace(' ', '-', ucwords($module === 'host' ? 'host establishment' : $module)).'-Import.xlsx';

        return response()->streamDownload(function () use ($book) {
            (new Xlsx($book))->save('php://output');
            $book->disconnectWorksheets();
        }, $name, ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control' => 'no-store']);
    }

    public function history(Request $request)
    {
        $this->authorizeCoordinator($request);
        $programIds = ($request->user()->role === Role::Admin ? Program::query() : $request->user()->programs())->where('is_active', true)->pluck('programs.id')->all();
        $module = (string) $request->query('module', 'student');
        abort_unless(isset(self::TEMPLATES[$module]), 422, 'Unknown import type.');
        $batches = DB::table('excel_imports')->where('user_id', $request->user()->id)->where('module', $module)
            ->where(fn ($q) => $q->whereNull('preview')->orWhereIn('preview->program_id', $programIds))
            ->orderByDesc('created_at')->orderByDesc('id')->paginate(10, ['id', 'module', 'filename', 'created_at', 'updated_at', 'result', 'preview', 'undone_at', 'undo_result']);
        $undoable = DB::table('excel_import_records')->whereIn('excel_import_id', $batches->getCollection()->pluck('id'))->distinct()->pluck('excel_import_id')->flip();
        $batches->through(function ($batch) use ($undoable) {
            $batch->result = $batch->result ? json_decode($batch->result, true) : null;
            $batch->undo_result = $batch->undo_result ? json_decode($batch->undo_result, true) : null;
            $batch->can_undo = $batch->result !== null && ! $batch->undone_at && $undoable->has($batch->id);
            // One line a person understands: how many rows, and how many need fixing before it can be imported.
            $preview = $batch->preview ? json_decode($batch->preview, true) : null;
            $checked = collect($preview['rows'] ?? []);
            $batch->summary = ['rows' => $checked->count(), 'need_fixing' => $checked->filter(fn ($r) => ! empty($r['errors']))->count()];
            unset($batch->preview);
            // Live activation state (link sent / activated / expired); "email failed" is kept from the import.
            $numbers = collect($batch->result['rows'] ?? [])->filter(fn ($row) => isset($row['activation']))->pluck('student_id')->all();
            if ($numbers) {
                // The same Student ID can exist once in test data and once in real data: use the accounts this
                // import created (imports made before Undo existed fall back to the Student ID alone).
                $created = DB::table('excel_import_records')->where('excel_import_id', $batch->id)->where('model', User::class)->pluck('record_id');
                $users = Student::whereIn('student_number', $numbers)->when($created->isNotEmpty(), fn ($q) => $q->whereIn('user_id', $created))
                    ->pluck('user_id', 'student_number');
                $states = AccountActivation::statusFor($users->values()->all());
                foreach ($batch->result['rows'] as &$row) {
                    if (! isset($row['activation'])) {
                        continue;
                    }
                    $live = $states[$users[$row['student_id']] ?? 0] ?? null;
                    // A failed e-mail stays visible until the student activates (a re-sent link shows as sent).
                    if ($live === 'activated' || $row['activation'] !== 'email_failed') {
                        $row['activation'] = $live ?? $row['activation'];
                    }
                }
                unset($row);
            }
            $batch->credentials_available = DB::table('import_credential_handoffs')->where('import_id', $batch->id)->whereNull('consumed_at')->where('expires_at', '>', now())->exists();

            return $batch;
        });

        return response()->json($batches, headers: ['Cache-Control' => 'no-store']);
    }

    /**
     * Deletes one import record permanently: the uploaded workbook, its preview and result, and any unused
     * one-time login details. The students it created or updated are kept. Only the person who imported it.
     */
    public function destroy(Request $request, string $id)
    {
        $batch = $this->batch($request, $id);
        DB::transaction(function () use ($batch) {
            DB::table('import_credential_handoffs')->where('import_id', $batch->id)->delete();
            DB::table('excel_imports')->where('id', $batch->id)->delete();
        });
        // Import ids are not numbers, so the entry is recorded on the person who deleted it.
        Audit::record($request->user(), 'import.history_deleted', $request->user(), ['import_id' => $batch->id, 'filename' => $batch->filename, 'module' => $batch->module]);

        return response()->noContent();
    }

    /**
     * Undo an import made by mistake: removes what it added that nothing uses yet (see ImportUndo); what is already
     * in use is kept and listed. The import stays in the history, marked as undone. Only the person who imported it.
     */
    public function undo(Request $request, string $id)
    {
        $batch = $this->batch($request, $id);
        abort_unless($batch->result, 422, 'This import was never saved, so there is nothing to undo.');
        abort_if($batch->undone_at, 409, 'This import was already undone.');
        abort_unless(DB::table('excel_import_records')->where('excel_import_id', $id)->exists(), 422,
            'This import added nothing new that can be removed (or it was made before Undo existed).');
        $outcome = DB::transaction(function () use ($request, $batch) {
            DB::table('excel_imports')->where('id', $batch->id)->lockForUpdate()->first();
            $outcome = ImportUndo::undo($batch->id);
            DB::table('excel_imports')->where('id', $batch->id)->update(['undone_at' => now(), 'undo_result' => json_encode($outcome, JSON_THROW_ON_ERROR), 'updated_at' => now()]);
            Audit::record($request->user(), 'import.undone', $request->user(), ['import_id' => $batch->id, 'filename' => $batch->filename, 'module' => $batch->module] + $outcome);

            return $outcome;
        });

        return response()->json($outcome);
    }

    public function credentials(Request $request, string $id)
    {
        $batch = $this->batch($request, $id);
        $preview = json_decode($batch->preview, true);
        CoordinatorExcelImport::authorize($request->user(), $preview['program_id']);
        $credentials = DB::transaction(function () use ($request, $id) {
            $handoff = DB::table('import_credential_handoffs')->where('import_id', $id)->where('user_id', $request->user()->id)->lockForUpdate()->first();
            abort_unless($handoff && ! $handoff->consumed_at && now()->lt($handoff->expires_at), 410, 'Credential download has expired or already been used. Existing passwords have not been reset.');
            $value = json_decode(Crypt::decryptString($handoff->encrypted_credentials), true);
            DB::table('import_credential_handoffs')->where('import_id', $id)->update(['encrypted_credentials' => null, 'consumed_at' => now()]);

            return $value;
        });
        // A text file preserves leading zeros and is not executable as spreadsheet formulas.
        $content = "Student ID\tTemporary password\r\n";
        foreach ($credentials as $credential) {
            $content .= $credential['student_id']."\t".$credential['temporary_password']."\r\n";
        }

        return response()->json(['content' => $content], headers: ['Cache-Control' => 'no-store, private', 'Pragma' => 'no-cache']);
    }

    private function authorizeCoordinator(Request $request): void
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true) && $request->user()->status === AccountStatus::Active, 403);
    }

    private function batch(Request $request, string $id)
    {
        $this->authorizeCoordinator($request);
        $batch = DB::table('excel_imports')->where('id', $id)->where('user_id', $request->user()->id)->first();
        abort_unless($batch, 404);

        return $batch;
    }

    public function reference(Request $request)
    {
        $this->authorizeCoordinator($request);
        $ids = ($request->user()->role === Role::Admin ? Program::query() : $request->user()->programs())->where('is_active', true)->pluck('programs.id');

        return response()->json([
            'programs' => Program::whereIn('id', $ids)->orderByRaw(Program::DISPLAY_ORDER)->get(['id', 'code', 'name', 'required_ojt_hours']),
            'terms' => AcademicTerm::whereNull('archived_at')->where('is_synthetic', SyntheticData::testView($request))->orderByDesc('starts_on')->get(['id', 'code', 'name', 'academic_year', 'starts_on', 'ends_on', 'dates_approximate', 'is_active', 'is_synthetic'])
                ->map(fn (AcademicTerm $term) => [...$term->only(['id', 'code', 'name', 'starts_on', 'ends_on', 'is_active', 'is_synthetic']),
                    'label' => AcademicCalendar::label($term), 'label_with_dates' => AcademicCalendar::label($term, true)]),
            // Which terms each program already runs, so the student import can preselect the right one.
            'program_terms' => ProgramTerm::whereIn('program_id', $ids)->whereHas('academicTerm', fn ($t) => $t->where('is_synthetic', SyntheticData::testView($request)))->get(['program_id', 'academic_term_id', 'is_active']),
            'hosts' => SyntheticData::shared($request, HostAccess::query($request->user()), 'host_establishments.is_synthetic')->orderBy('name')->get(['id', 'name', 'address', 'city']),
            'opportunities' => SyntheticData::hide($request, Opportunity::query(), 'opportunities.is_synthetic')->whereHas('programs', fn ($q) => $q->whereIn('programs.id', $ids))->with('programs:id,code')->get(['id', 'title', 'host_establishment_id', 'academic_term_id', 'status']),
            'fields' => array_keys(CoordinatorWorkbook::ALIASES),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    public function upload(Request $request)
    {
        $this->authorizeCoordinator($request);
        $request->validate(['file' => ['required', 'file', 'mimes:xlsx,xls', 'max:10240'], 'module' => 'sometimes|in:student,host,opportunity,agreement']);
        abort_if($request->user()->role === Role::Admin && $request->input('module', 'student') !== 'student', 403);
        $file = $request->file('file');
        $sheets = CoordinatorWorkbook::read($file->getRealPath());
        $id = (string) Str::uuid();
        DB::table('excel_imports')->insert(['id' => $id, 'user_id' => $request->user()->id, 'filename' => basename($file->getClientOriginalName()),
            'module' => $request->input('module', 'student'), 'workbook' => json_encode($sheets, JSON_THROW_ON_ERROR), 'created_at' => now(), 'updated_at' => now()]);

        return response()->json(['id' => $id, 'sheets' => $sheets], 201, ['Cache-Control' => 'no-store']);
    }

    public function map(Request $request, string $id)
    {
        $batch = $this->batch($request, $id);
        abort_if($batch->result, 409, 'This import has already been confirmed. Upload another workbook to start a new import.');
        $data = $request->validate(['sheet' => 'required|integer|min:0', 'mapping' => 'present|array', 'mapping.*' => 'nullable|integer|between:0,99']);
        $sheets = json_decode($batch->workbook, true);
        abort_unless(isset($sheets[$data['sheet']]), 422, 'Unknown sheet.');
        abort_if(array_diff(array_keys($data['mapping']), array_keys(CoordinatorWorkbook::ALIASES)) !== [], 422, 'Unknown mapped field.');
        // On a company list a plain "Capacity" column is the number of interns the company takes, not one opening's slots.
        if ($batch->module === 'host' && isset($data['mapping']['capacity']) && ! isset($data['mapping']['host_capacity'])) {
            $data['mapping']['host_capacity'] = $data['mapping']['capacity'];
            unset($data['mapping']['capacity']);
        }
        $rows = CoordinatorWorkbook::rows($sheets, $data['sheet'], $data['mapping']);
        foreach ($rows as &$row) {
            $row['kind'] = $batch->module;
        }

        return response()->json(['rows' => $rows], headers: ['Cache-Control' => 'no-store']);
    }

    public function preview(Request $request, string $id)
    {
        $batch = $this->batch($request, $id);
        abort_if($batch->result, 409, 'Import already confirmed.');
        $data = $request->validate(['program_id' => 'required|integer', 'academic_term_id' => ($batch->module === 'agreement' ? 'nullable' : 'required').'|integer|exists:academic_terms,id',
            'rows' => 'required|array|min:1|max:1000', 'rows.*' => 'required|array', 'rows.*.*' => 'nullable']);
        foreach ($data['rows'] as $row) {
            foreach ($row as $value) {
                abort_if(is_array($value) || is_object($value) || (is_string($value) && strlen($value) > 10000), 422, 'Invalid row value.');
            }
        }
        foreach ($data['rows'] as $row) {
            abort_unless(($row['kind'] ?? '') === $batch->module, 422, 'Record type must match the module where you uploaded this workbook.');
        }
        $preview = CoordinatorExcelImport::inspect($request->user(), $data);
        $revision = Str::random(64);
        DB::table('excel_imports')->where('id', $id)->whereNull('result')->update(['preview' => json_encode($preview, JSON_THROW_ON_ERROR), 'revision' => $revision, 'updated_at' => now()]);

        return response()->json($preview + ['revision' => $revision], headers: ['Cache-Control' => 'no-store']);
    }

    public function confirm(Request $request, string $id)
    {
        $this->batch($request, $id);
        $data = $request->validate(['revision' => 'required|string|size:64']);
        // Serialize imports across programs: Student IDs and HTE identity are institution-wide.
        $lock = DB::selectOne("SELECT GET_LOCK('internmatch_excel_import', 10) AS acquired");
        abort_unless((int) $lock->acquired === 1, 409, 'Another import is saving. Please retry.');
        $toActivate = [];
        // Note every record this import creates, so it can be undone if it was a mistake.
        ImportUndo::track();
        // A whole class (up to 1,000 rows) is saved in one go.
        set_time_limit(110);
        try {
            $result = DB::transaction(function () use ($request, $id, $data, &$toActivate) {
                $batch = DB::table('excel_imports')->where('id', $id)->where('user_id', $request->user()->id)->lockForUpdate()->first();
                abort_unless($batch && $batch->revision === $data['revision'], 409, 'Preview changed. Validate again before confirming.');
                $preview = json_decode($batch->preview, true);
                CoordinatorExcelImport::authorize($request->user(), $preview['program_id']);
                if ($batch->result) {
                    return json_decode($batch->result, true);
                }
                $fresh = CoordinatorExcelImport::inspect($request->user(), ['program_id' => $preview['program_id'], 'academic_term_id' => $preview['academic_term_id'], 'rows' => array_column($preview['rows'], 'row')]);
                abort_if(collect($fresh['rows'])->contains(fn ($entry) => count($entry['errors']) > 0), 422, 'There are unresolved or newly changed conflicts. Validate again and correct or skip those rows.');
                $result = ['existing_accounts' => 0, 'enrollments_created' => 0, 'enrollments_updated' => 0, 'successful' => 0, 'updated' => 0, 'skipped' => 0, 'failed' => 0, 'rows' => []];
                $fresh['import_id'] = $id;
                $credentials = [];
                foreach ($fresh['rows'] as $entry) {
                    $status = 'skipped';
                    $message = 'Skipped by coordinator.';
                    if (! ($entry['row']['skip'] ?? false)) {
                        try {
                            $rowCredentials = [];
                            $current = null;
                            $status = DB::transaction(function () use ($request, $fresh, $entry, &$rowCredentials, &$current) {
                                $current = CoordinatorExcelImport::inspect($request->user(), ['program_id' => $fresh['program_id'], 'academic_term_id' => $fresh['academic_term_id'], 'rows' => [$entry['row']]])['rows'][0];
                                if ($current['errors']) {
                                    throw new \RuntimeException(implode(' ', $current['errors']));
                                }

                                return CoordinatorExcelImport::saveRow($request->user(), $fresh, $current, $rowCredentials);
                            });
                            if ($entry['row']['kind'] === 'student') {
                                if (isset($entry['matched']['student_id']) || isset($entry['matched']['user_id'])) {
                                    $result['existing_accounts']++;
                                }
                                if (! isset($current['matched']['enrollment_id']) && $status !== 'skipped') {
                                    $result['enrollments_created']++;
                                }
                                if (isset($current['matched']['enrollment_id']) && $status === 'updated') {
                                    $result['enrollments_updated']++;
                                }
                            }
                            $credentials = array_merge($credentials, $rowCredentials);
                            $message = match ($status) {
                                'successful' => 'New records saved.', 'updated' => 'Existing identity matched; new links or explicitly requested missing fields saved.', default => 'Already exists; no duplicate created.'
                            };
                        } catch (\Throwable $error) {
                            $status = 'failed';
                            $message = $error instanceof QueryException ? 'Database conflict. No changes from this row were saved. Refresh and review the existing record.' : $error->getMessage();
                        }
                    }
                    $result[$status]++;
                    $result['rows'][] = ['source' => $entry['row']['source'], 'student_id' => $entry['row']['student_id'] ?? null, 'status' => $status, 'message' => $message];
                }
                // Spec §17A-B: no passwords are handed to anyone; links are e-mailed after the import commits.
                $toActivate = $credentials;
                $result['new_accounts'] = count($credentials);
                DB::table('excel_imports')->where('id', $id)->update(['result' => json_encode($result, JSON_THROW_ON_ERROR), 'updated_at' => now()]);
                ImportUndo::stop($id);
                DB::table('audit_logs')->insert(['actor_id' => $request->user()->id, 'program_id' => $preview['program_id'], 'action' => 'coordinator.excel_imported',
                    'subject_type' => 'user', 'subject_id' => $request->user()->id, 'changes' => json_encode(['import_id' => $id, 'counts' => array_diff_key($result, ['rows' => true])]), 'created_at' => now()]);

                return $result;
            });
        } finally {
            ImportUndo::forget();
            DB::select("SELECT RELEASE_LOCK('internmatch_excel_import')");
        }
        if ($toActivate) {
            $links = array_column($toActivate, 'activate_user_id', 'student_id');
            foreach ($result['rows'] as &$row) {
                if (isset($links[$row['student_id'] ?? ''])) {
                    $row['activation'] = 'link_sent';
                }
            }
            unset($row);
            $result['activation_links_sent'] = count($links);
            $result['activation_email_failed'] = 0;
            DB::table('excel_imports')->where('id', $id)->update(['result' => json_encode($result, JSON_THROW_ON_ERROR), 'updated_at' => now()]);
            // The worker sends the e-mails; one that keeps failing is marked in the import history.
            foreach ($links as $studentId => $userId) {
                rescue(function () use ($request, $userId, $id, $studentId): void {
                    SendImportActivationLink::dispatch($request->user()->id, $userId, $id, (string) $studentId);
                });
            }
        }

        return response()->json($result, headers: ['Cache-Control' => 'no-store']);
    }
}
