<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\PlacementListStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\PlacementListSubmission;
use App\Models\Program;
use App\Models\User;
use App\Notifications\PlacementListNotification;
use App\Policies\PlacementListSubmissionPolicy;
use App\Services\ApprovalSlip;
use App\Services\Audit;
use App\Services\Signatures;
use App\Support\AcademicCalendar;
use App\Support\PersonName;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;

/**
 * Final placement list for a program and batch (academic term). Coordinators upload and submit it; the dean approves
 * it or returns it with remarks; a returned list can be submitted again as a new version; an approved list is locked.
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

    private function present(PlacementListSubmission $s, User $viewer): array
    {
        return [
            'id' => $s->id, 'program_id' => $s->program_id, 'program' => $s->program?->code,
            'academic_term_id' => $s->academic_term_id, 'batch' => $s->academicTerm ? AcademicCalendar::label($s->academicTerm, true) : null,
            'version' => $s->version, 'file_name' => $s->original_filename, 'file_size' => $s->file_size,
            'is_pdf' => $s->mime_type === 'application/pdf',
            'coordinator_notes' => $s->coordinator_notes, 'status' => $s->status->value, 'status_label' => $s->status->label(),
            'submitted_by' => PersonName::format($s->submitter?->name), 'submitted_at' => $s->submitted_at?->toIso8601String(),
            'reviewed_by' => PersonName::format($s->reviewer?->name), 'reviewed_at' => $s->reviewed_at?->toIso8601String(),
            'dean_remarks' => $s->dean_remarks, 'can_review' => $s->status === PlacementListStatus::Pending && Gate::forUser($viewer)->allows('review', $s),
        ];
    }

    /** One program and batch: the current status and every version. */
    public function batch(Request $request)
    {
        Gate::authorize('viewAny', PlacementListSubmission::class);
        $programs = $this->programs($request->user());
        $data = $request->validate(['program_id' => ['nullable', 'integer'], 'academic_term_id' => ['required', 'integer', 'exists:academic_terms,id']]);
        $programId = (int) ($data['program_id'] ?? $programs->first()?->id);
        abort_unless($programId && Gate::allows('viewProgram', [PlacementListSubmission::class, $programId]), 403);
        $versions = SyntheticData::hide($request, PlacementListSubmission::query())->with(['program', 'academicTerm', 'submitter', 'reviewer'])
            ->where('program_id', $programId)->where('academic_term_id', $data['academic_term_id'])->orderByDesc('version')->get();
        $latest = $versions->first();
        $locked = $versions->contains(fn ($s) => $s->status === PlacementListStatus::Approved);
        $pending = $versions->contains(fn ($s) => $s->status === PlacementListStatus::Pending);

        return response()->json([
            'programs' => $programs, 'program_id' => $programId,
            'status' => $latest?->status->value ?? 'not_submitted', 'status_label' => $latest?->status->label() ?? 'Not Submitted',
            'can_submit' => ! $locked && ! $pending && Gate::allows('create', [PlacementListSubmission::class, $programId]),
            'versions' => $versions->map(fn ($s) => $this->present($s, $request->user()))->values(),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    /** Dean and admin: lists waiting for approval, or decided ones (history). */
    public function index(Request $request)
    {
        Gate::authorize('viewAny', PlacementListSubmission::class);
        $data = $request->validate(['tab' => ['nullable', 'in:pending,history']]);
        $ids = $this->programs($request->user())->pluck('id');
        $query = fn () => SyntheticData::hide($request, PlacementListSubmission::query())->whereIn('program_id', $ids);
        $page = $query()->with(['program', 'academicTerm', 'submitter', 'reviewer'])
            ->when(($data['tab'] ?? 'pending') === 'pending', fn ($q) => $q->where('status', 'pending'), fn ($q) => $q->where('status', '!=', 'pending'))
            ->orderByDesc(($data['tab'] ?? 'pending') === 'pending' ? 'submitted_at' : 'reviewed_at')->orderByDesc('id')->paginate(10);

        return response()->json([...$page->through(fn ($s) => $this->present($s, $request->user()))->toArray(),
            'counts' => ['pending' => $query()->where('status', 'pending')->count(), 'history' => $query()->where('status', '!=', 'pending')->count()]],
            headers: ['Cache-Control' => 'no-store']);
    }

    /** Coordinator: upload and submit a version. */
    public function store(Request $request)
    {
        $data = $request->validate([
            'program_id' => ['required', 'integer', 'exists:programs,id'],
            'academic_term_id' => ['required', 'integer', 'exists:academic_terms,id'],
            'file' => ['required', 'file', 'mimes:'.self::TYPES, 'max:10240'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ], ['file.mimes' => 'Upload a PDF, Word (DOCX) or Excel (XLSX) file.', 'file.max' => 'The file must be 10 MB or smaller.']);
        Gate::authorize('create', [PlacementListSubmission::class, (int) $data['program_id']]);
        $term = AcademicTerm::findOrFail($data['academic_term_id']);
        abort_if($term->archived_at !== null, 422, 'This batch is archived.');
        $synthetic = SyntheticData::savingAsTest();
        SyntheticData::ensureSameEnvironment($term, $synthetic);
        $file = $request->file('file');
        $path = $file->store('placement-lists', 'local');
        abort_unless(is_string($path), 503, 'The file could not be stored. Please try again.');

        try {
            $submission = DB::transaction(function () use ($request, $data, $file, $path, $synthetic) {
                $existing = PlacementListSubmission::query()->where('program_id', $data['program_id'])->where('academic_term_id', $data['academic_term_id'])
                    ->where('is_synthetic', $synthetic)->lockForUpdate()->get();
                abort_if($existing->contains(fn ($s) => $s->status === PlacementListStatus::Approved), 409, 'The final placement list for this batch is already approved and locked.');
                abort_if($existing->contains(fn ($s) => $s->status === PlacementListStatus::Pending), 409, 'A list is already waiting for the Dean. Wait for the decision before uploading again.');

                return PlacementListSubmission::create([
                    'program_id' => $data['program_id'], 'academic_term_id' => $data['academic_term_id'], 'version' => ((int) $existing->max('version')) + 1,
                    'disk' => 'local', 'file_path' => $path, 'original_filename' => mb_substr(basename($file->getClientOriginalName()), 0, 255),
                    'mime_type' => (string) $file->getMimeType(), 'file_size' => (int) $file->getSize(),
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
            'Final placement list to approve: '.$submission->program->code,
            PersonName::format($request->user()->name).' submitted the final placement list for '.$submission->program->code.', '
                .AcademicCalendar::label($submission->academicTerm, true).' (version '.$submission->version.').',
            '/dean/placement-lists'));

        return response()->json(['data' => $this->present($submission->fresh(['program', 'academicTerm', 'submitter', 'reviewer']), $request->user())], 201);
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
                ? 'The Dean approved the final placement list for '.$batch.' (version '.$submission->version.'). Deployment can start.'
                : 'The Dean returned the final placement list for '.$batch.' (version '.$submission->version.'). Remarks: '.$remarks,
            '/coordinator/placement-list'));

        return response()->json(['data' => $this->present($submission, $request->user())]);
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

        return ApprovalSlip::response('Final Placement List Approval', [
            'Program' => $submission->program?->code,
            'Batch' => $submission->academicTerm ? AcademicCalendar::label($submission->academicTerm, true) : null,
            'Version' => (string) $submission->version,
            'Submitted by' => $submission->submitter?->name,
            'Approved file' => $submission->original_filename,
            'SHA-256 fingerprint' => $fingerprint,
            'Approved on' => $decided,
            'Reference no.' => 'PL-'.str_pad((string) $submission->id, 6, '0', STR_PAD_LEFT),
        ], (string) $submission->reviewer?->name, $decided, $submission->reviewer_signature_id, (bool) $submission->is_synthetic,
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
