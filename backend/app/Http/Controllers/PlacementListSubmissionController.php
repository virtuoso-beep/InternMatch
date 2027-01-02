<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\PlacementListStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\PlacementListSubmission;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\User;
use App\Notifications\PlacementListNotification;
use App\Policies\PlacementListSubmissionPolicy;
use App\Services\ApprovalSlip;
use App\Services\Audit;
use App\Services\FinalPlacementList;
use App\Services\Signatures;
use App\Support\AcademicCalendar;
use App\Support\PersonName;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Final placement list for a program and batch (academic term). The list is made from the saved placements; a
 * coordinator checks it and sends it (a signed file can be attached). The dean approves it or returns it with remarks. A returned
 * list can be sent again as a new version. After approval, only changes (students added, moved or removed) can be sent.
 * Files are on the private disk and only reachable through the checked download route.
 */
class PlacementListSubmissionController extends Controller
{
    private const TYPES = 'pdf,docx,xlsx';

    /** Programs the viewer can see lists for, in the usual order. */
    private function programs(User $user)
    {
        $query = Program::query()->orderByRaw(Program::DISPLAY_ORDER);

        return ($user->role === Role::Admin ? $query : $query->whereIn('id', PlacementListSubmissionPolicy::programIds($user)))->get(['id', 'code', 'name']);
    }

    /** @param array<string, true> $finished */
    private function present(PlacementListSubmission $s, User $viewer, array $finished = []): array
    {
        return [
            'id' => $s->id, 'program_id' => $s->program_id, 'program' => $s->program?->code,
            'academic_term_id' => $s->academic_term_id, 'batch' => $s->academicTerm ? AcademicCalendar::label($s->academicTerm, true) : null,
            'version' => $s->version, 'file_name' => $s->original_filename, 'file_size' => $s->file_size,
            'is_pdf' => $s->mime_type === 'application/pdf',
            'student_count' => $s->student_count, 'changes' => $s->changes,
            'finished' => isset($finished[FinalPlacementList::key($s->program_id, $s->academic_term_id, $s->is_synthetic)]),
            'coordinator_notes' => $s->coordinator_notes, 'status' => $s->status->value, 'status_label' => $s->status->label(),
            'submitted_by' => PersonName::format($s->submitter?->name), 'submitted_at' => $s->submitted_at?->toIso8601String(),
            'reviewed_by' => PersonName::format($s->reviewer?->name), 'reviewed_at' => $s->reviewed_at?->toIso8601String(),
            'dean_remarks' => $s->dean_remarks, 'can_review' => $s->status === PlacementListStatus::Pending && Gate::forUser($viewer)->allows('review', $s),
        ];
    }

    /** @param iterable<PlacementListSubmission> $lists */
    private function finished(iterable $lists): array
    {
        return FinalPlacementList::finished(collect($lists)->map(fn ($s) => [$s->program_id, $s->academic_term_id, $s->is_synthetic])->all());
    }

    /** One program and batch: the current status and every version; with=list adds the students, checks and changes. */
    public function batch(Request $request)
    {
        Gate::authorize('viewAny', PlacementListSubmission::class);
        $programs = $this->programs($request->user());
        $data = $request->validate(['program_id' => ['nullable', 'integer'], 'academic_term_id' => ['required', 'integer', 'exists:academic_terms,id'], 'with' => ['nullable', 'in:list']]);
        $programId = (int) ($data['program_id'] ?? $programs->first()?->id);
        abort_unless($programId && Gate::allows('viewProgram', [PlacementListSubmission::class, $programId]), 403);
        $versions = SyntheticData::hide($request, PlacementListSubmission::query()->withoutRows())->with(['program', 'academicTerm', 'submitter', 'reviewer'])
            ->where('program_id', $programId)->where('academic_term_id', $data['academic_term_id'])->orderByDesc('version')->get();
        $latest = $versions->first();
        $test = SyntheticData::testView($request);
        $termId = (int) $data['academic_term_id'];
        $students = FinalPlacementList::students($programId, $termId, $test);
        $approved = $versions->first(fn ($s) => $s->status === PlacementListStatus::Approved);
        $approvedRows = $approved && ! $approved->isFileOnly() ? (PlacementListSubmission::find($approved->id)->items ?? []) : null;
        $changes = $approvedRows === null ? [] : FinalPlacementList::changes($approvedRows, $students);
        $pending = $versions->first(fn ($s) => $s->status === PlacementListStatus::Pending);
        // Returned changes that were undone: the approved list is simply right again.
        $shown = ! $pending && $approved && $changes === [] ? $approved : $latest;
        $canSend = ! $pending && $students !== [] && (! $approved || $changes !== [])
            && AcademicTerm::whereKey($termId)->whereNull('archived_at')->exists() && Gate::allows('create', [PlacementListSubmission::class, $programId]);
        $finished = FinalPlacementList::finished([[$programId, $termId, $test]]);
        $list = [];
        if (($data['with'] ?? null) === 'list') {
            // A sent list stays as it was sent; before sending, and after a change, the page shows the saved placements.
            $sent = $pending && ! $pending->isFileOnly() ? (PlacementListSubmission::find($pending->id)->items ?? []) : null;
            $list = ['list' => [
                'students' => $sent ?? $students, 'fingerprint' => FinalPlacementList::fingerprint($students),
                'changes' => $pending ? ($pending->changes ?? []) : $changes,
                'not_ready' => $canSend && $finished === [] ? FinalPlacementList::notReady($programId, $termId, $test, $students) : null,
            ]];
        }

        return response()->json([
            'programs' => $programs, 'program_id' => $programId,
            'status' => $shown?->status->value ?? 'not_submitted', 'status_label' => $shown?->status->label() ?? 'Not Submitted',
            'can_submit' => $canSend, 'finished' => $finished !== [], ...$list,
            'versions' => $versions->map(fn ($s) => $this->present($s, $request->user(), $finished))->values(),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    /** The students of one sent list, for the person deciding on it. Null when it was sent as a file only. */
    public function students(PlacementListSubmission $submission)
    {
        Gate::authorize('view', $submission);

        return response()->json(['students' => $submission->isFileOnly() ? null : ($submission->items ?? []), 'changes' => $submission->changes ?? [],
            'not_ready' => $submission->checks], headers: ['Cache-Control' => 'no-store']);
    }

    /** Dean and admin: lists waiting for approval, or decided ones (history). */
    public function index(Request $request)
    {
        Gate::authorize('viewAny', PlacementListSubmission::class);
        $data = $request->validate(['tab' => ['nullable', 'in:pending,history']]);
        $ids = $this->programs($request->user())->pluck('id');
        $query = fn () => SyntheticData::hide($request, PlacementListSubmission::query()->withoutRows())->whereIn('program_id', $ids);
        $page = $query()->with(['program', 'academicTerm', 'submitter', 'reviewer'])
            ->when(($data['tab'] ?? 'pending') === 'pending', fn ($q) => $q->where('status', 'pending'), fn ($q) => $q->where('status', '!=', 'pending'))
            ->orderByDesc(($data['tab'] ?? 'pending') === 'pending' ? 'submitted_at' : 'reviewed_at')->orderByDesc('id')->paginate(10);

        $finished = $this->finished($page->items());

        return response()->json([...$page->through(fn ($s) => $this->present($s, $request->user(), $finished))->toArray(),
            'counts' => ['pending' => $query()->where('status', 'pending')->count(), 'history' => $query()->where('status', '!=', 'pending')->count()]],
            headers: ['Cache-Control' => 'no-store']);
    }

    /** Coordinator: send the list (made from the saved placements), or the changes since the approved one. */
    public function store(Request $request)
    {
        $data = $request->validate([
            'program_id' => ['required', 'integer', 'exists:programs,id'],
            'academic_term_id' => ['required', 'integer', 'exists:academic_terms,id'],
            'file' => ['nullable', 'file', 'mimes:'.self::TYPES, 'max:10240'],
            'notes' => ['nullable', 'string', 'max:2000'],
            'fingerprint' => ['nullable', 'string', 'max:64'],
        ], ['file.mimes' => 'Upload a PDF, Word (DOCX) or Excel (XLSX) file.', 'file.max' => 'The file must be 10 MB or smaller.']);
        Gate::authorize('create', [PlacementListSubmission::class, (int) $data['program_id']]);
        $term = AcademicTerm::findOrFail($data['academic_term_id']);
        abort_if($term->archived_at !== null, 422, 'This batch is archived.');
        $synthetic = SyntheticData::savingAsTest();
        SyntheticData::ensureSameEnvironment($term, $synthetic);
        $program = Program::findOrFail($data['program_id']);
        $students = FinalPlacementList::students($program->id, $term->id, $synthetic);
        abort_if($students === [], 422, 'No student has an approved company yet. Approve placements first, then send the list.');
        // The list on the coordinator's screen must be the one that is sent.
        abort_if(filled($data['fingerprint'] ?? null) && $data['fingerprint'] !== FinalPlacementList::fingerprint($students), 409,
            'The placements changed while you were checking. Look at the list again, then send it.');
        $versions = fn () => PlacementListSubmission::query()->withoutRows()->where('program_id', $program->id)->where('academic_term_id', $term->id)->where('is_synthetic', $synthetic);
        $changes = $this->changesToSend($versions()->get(), $students);
        $checks = FinalPlacementList::finished([[$program->id, $term->id, $synthetic]]) === [] ? FinalPlacementList::notReady($program->id, $term->id, $synthetic, $students) : null;
        $version = ((int) $versions()->max('version')) + 1;
        $file = $request->file('file');
        if ($file) {
            $path = $file->store('placement-lists', 'local');
            $about = ['original_filename' => mb_substr(basename($file->getClientOriginalName()), 0, 255), 'mime_type' => (string) $file->getMimeType(), 'file_size' => (int) $file->getSize()];
        } else {
            $pdf = FinalPlacementList::pdf(['title' => $changes ? 'Changes to the Final Placement List' : 'Final Placement List', 'program' => $program->code,
                'batch' => AcademicCalendar::label($term, true), 'version' => $version, 'students' => $students, 'changes' => $changes, 'synthetic' => $synthetic,
                'sender' => PersonName::format($request->user()->name), 'sentAt' => now(config('internmatch.timezone', 'Asia/Manila'))->format('F j, Y')]);
            $path = 'placement-lists/'.Str::random(40).'.pdf';
            $path = Storage::disk('local')->put($path, $pdf) ? $path : false;
            $about = ['original_filename' => $program->code.' Final Placement List version '.$version.'.pdf', 'mime_type' => 'application/pdf', 'file_size' => strlen($pdf)];
        }
        abort_unless(is_string($path), 503, 'The file could not be stored. Please try again.');

        try {
            $submission = DB::transaction(function () use ($request, $data, $program, $term, $versions, $version, $students, $changes, $checks, $about, $path, $synthetic) {
                // One send at a time for a program and batch.
                ProgramTerm::query()->where('program_id', $program->id)->where('academic_term_id', $term->id)->lockForUpdate()->get(['id']);
                $existing = $versions()->lockForUpdate()->get();
                $this->changesToSend($existing, $students);
                abort_if(((int) $existing->max('version')) + 1 !== $version, 409, 'Someone else just sent this list. Reload the page.');

                return PlacementListSubmission::create([
                    'program_id' => $program->id, 'academic_term_id' => $term->id, 'version' => $version,
                    'disk' => 'local', 'file_path' => $path, ...$about,
                    'student_count' => count($students), 'items' => $students, 'changes' => $changes, 'checks' => $checks,
                    'coordinator_notes' => trim((string) ($data['notes'] ?? '')) ?: null, 'status' => PlacementListStatus::Pending,
                    'submitted_by' => $request->user()->id, 'submitted_at' => now(), 'is_synthetic' => $synthetic,
                ]);
            });
        } catch (\Throwable $e) {
            Storage::disk('local')->delete($path);
            throw $e;
        }
        $submission->load(['program', 'academicTerm']);
        Audit::record($request->user(), 'placement_list.submitted', $submission, ['version' => $submission->version, 'file' => $submission->original_filename], $submission->program_id);
        $this->deans($submission->program_id)->each->notify(new PlacementListNotification(
            ($changes ? 'Changes to a final placement list to approve: ' : 'Final placement list to approve: ').$submission->program->code,
            PersonName::format($request->user()->name).($changes ? ' sent changes to the final placement list for ' : ' submitted the final placement list for ').$submission->program->code.', '
                .AcademicCalendar::label($submission->academicTerm, true).' (version '.$submission->version.($changes ? ': '.FinalPlacementList::summary($changes) : '').').',
            '/dean/placement-lists'));

        return response()->json(['data' => $this->present($submission->fresh(['program', 'academicTerm', 'submitter', 'reviewer']), $request->user(), $this->finished([$submission]))], 201);
    }

    /** Stops a list that may not be sent now; else the changes since the approved list, or null for a first list. */
    private function changesToSend(iterable $versions, array $students): ?array
    {
        $versions = collect($versions)->sortByDesc('version');
        abort_if($versions->contains(fn ($s) => $s->status === PlacementListStatus::Pending), 409, 'A list is already waiting for the Dean. Wait for the decision before sending again.');
        $approved = $versions->first(fn ($s) => $s->status === PlacementListStatus::Approved);
        if (! $approved) {
            return null;
        }
        $changes = $approved->isFileOnly() ? [] : FinalPlacementList::changes(PlacementListSubmission::find($approved->id)->items ?? [], $students);
        abort_if($changes === [], 409, 'The final placement list for this batch is already approved, and no student was added, moved or removed since.');

        return $changes;
    }

    public function approve(Request $request, PlacementListSubmission $submission)
    {
        return $this->decide($request, $submission, PlacementListStatus::Approved, null);
    }

    public function returnForRevision(Request $request, PlacementListSubmission $submission)
    {
        $data = $request->validate(['remarks' => ['required', 'string', 'min:3', 'max:2000']],
            ['remarks.required' => 'Write the remarks: what the coordinator needs to change.']);

        return $this->decide($request, $submission, PlacementListStatus::Returned, trim($data['remarks']));
    }

    private function decide(Request $request, PlacementListSubmission $submission, PlacementListStatus $status, ?string $remarks)
    {
        Gate::authorize('review', $submission);
        DB::transaction(function () use ($request, $submission, $status, $remarks) {
            $row = PlacementListSubmission::whereKey($submission->id)->lockForUpdate()->firstOrFail();
            abort_unless($row->status === PlacementListStatus::Pending, 409, 'This list was already decided.');
            $row->update(['status' => $status, 'reviewed_by' => $request->user()->id, 'reviewed_at' => now(), 'dean_remarks' => $remarks,
                // An approval carries the Dean's saved signature onto the approval slip.
                'reviewer_signature_id' => $status === PlacementListStatus::Approved ? Signatures::current($request->user())?->id : null]);
        });
        $submission = $submission->fresh(['program', 'academicTerm', 'submitter', 'reviewer']);
        Audit::record($request->user(), 'placement_list.'.($status === PlacementListStatus::Approved ? 'approved' : 'returned'), $submission,
            ['version' => $submission->version, 'remarks' => $remarks], $submission->program_id);
        $batch = $submission->program->code.', '.AcademicCalendar::label($submission->academicTerm, true);
        $this->coordinators($submission->program_id)->each->notify(new PlacementListNotification(
            $status === PlacementListStatus::Approved ? 'Final placement list approved: '.$submission->program->code : 'Final placement list returned: '.$submission->program->code,
            $status === PlacementListStatus::Approved
                ? 'The Dean approved the final placement list for '.$batch.' (version '.$submission->version.'). '.($this->finished([$submission]) ? 'It is kept for records.' : 'Deployment can start.')
                : 'The Dean returned the final placement list for '.$batch.' (version '.$submission->version.'). Remarks: '.$remarks,
            '/coordinator/placement-list'));

        return response()->json(['data' => $this->present($submission, $request->user(), $this->finished([$submission]))]);
    }

    /** The file, only through this checked route (inline for a PDF preview unless ?download=1). */
    public function file(Request $request, PlacementListSubmission $submission)
    {
        Gate::authorize('download', $submission);
        abort_unless(Storage::disk($submission->disk)->exists($submission->file_path), 404);
        $inline = $submission->mime_type === 'application/pdf' && ! $request->boolean('download');

        return Storage::disk($submission->disk)->response($submission->file_path, $submission->original_filename,
            ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff', 'Content-Type' => $submission->mime_type],
            $inline ? 'inline' : 'attachment');
    }

    /** The approval slip with the Dean's saved signature. Same access as the list file. */
    public function slip(Request $request, PlacementListSubmission $submission)
    {
        Gate::authorize('download', $submission);
        abort_unless($submission->status === PlacementListStatus::Approved, 404);
        $submission->loadMissing(['program', 'academicTerm', 'submitter', 'reviewer']);
        $fingerprint = Storage::disk($submission->disk)->exists($submission->file_path)
            ? hash('sha256', (string) Storage::disk($submission->disk)->get($submission->file_path)) : null;
        $decided = $submission->reviewed_at?->setTimezone(config('internmatch.timezone', 'Asia/Manila'))->format('F j, Y g:i A');

        return ApprovalSlip::response('Final Placement List Approval', array_filter([
            'Program' => $submission->program?->code,
            'Batch' => $submission->academicTerm ? AcademicCalendar::label($submission->academicTerm, true) : null,
            'Version' => (string) $submission->version,
            'Students' => $submission->student_count === null ? null : (string) $submission->student_count,
            'Changes' => $submission->changes ? FinalPlacementList::summary($submission->changes) : null,
            'Submitted by' => $submission->submitter?->name,
            'Approved file' => $submission->original_filename,
            'SHA-256 fingerprint' => $fingerprint,
            'Approved on' => $decided,
            'Reference no.' => 'PL-'.str_pad((string) $submission->id, 6, '0', STR_PAD_LEFT),
        ], fn ($value) => $value !== null), (string) $submission->reviewer?->name, $decided, $submission->reviewer_signature_id, (bool) $submission->is_synthetic,
            'Placement List Approval PL-'.$submission->id);
    }

    private function deans(int $programId)
    {
        return $this->peopleOf($programId, Role::Dean);
    }

    private function coordinators(int $programId)
    {
        return $this->peopleOf($programId, Role::Coordinator);
    }

    private function peopleOf(int $programId, Role $role)
    {
        return User::query()->where('role', $role)->where('status', AccountStatus::Active)
            ->whereIn('id', DB::table('coordinator_program')->where('program_id', $programId)->whereNull('removed_at')->select('user_id'))->get();
    }
}
