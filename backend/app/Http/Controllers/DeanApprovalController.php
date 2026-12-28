<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Document;
use App\Models\Endorsement;
use App\Models\Moa;
use App\Models\Program;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Services\ApprovalSlip;
use App\Services\Audit;
use App\Services\DeanApprovals;
use App\Services\Signatures;
use App\Support\AcademicCalendar;
use App\Support\PersonName;
use App\Support\SyntheticData;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Dean approvals, linked to the real record: an agreement (it becomes Active when approved), an endorsement letter
 * (it counts for its students when approved) and a semester's placement list (deployment starts only for placements
 * in an approved list). Agreements and letters are sent automatically when the coordinator records them; the
 * coordinator sends a placement list (or re-sends a returned agreement) here. The dean approves or returns with a note.
 */
class DeanApprovalController extends Controller
{
    /** Kinds that existed before (shown for old requests only). */
    private const OLD_TYPES = [
        'extension' => 'Internship extension', 'move' => 'Move a student to another term',
        'not_continuing' => 'Student not continuing', 'other' => 'Other request',
    ];

    private function programs(User $user)
    {
        abort_unless(in_array($user->role, [Role::Coordinator, Role::Dean], true), 403);

        return DB::table('coordinator_program')->where('user_id', $user->id)->whereNull('removed_at')->pluck('program_id');
    }

    public function index(Request $request)
    {
        $programs = $this->programs($request->user());
        $data = $request->validate(['status' => ['nullable', 'in:pending,approved,returned,all']]);
        // Requests about students and semesters stay in their environment; real MOA requests (shared records) show in both.
        $test = SyntheticData::testView($request);
        $base = fn () => DB::table('dean_approvals')->whereIn('dean_approvals.program_id', $programs)
            ->where(fn ($q) => $q->where('dean_approvals.is_synthetic', $test)->orWhere(fn ($m) => $m->where('dean_approvals.type', 'moa')->where('dean_approvals.is_synthetic', false)));
        $page = $base()->when(($data['status'] ?? 'pending') !== 'all', fn ($q) => $q->where('dean_approvals.status', $data['status'] ?? 'pending'))
            ->leftJoin('users as r', 'r.id', '=', 'dean_approvals.requested_by')->leftJoin('users as d', 'd.id', '=', 'dean_approvals.decided_by')
            ->leftJoin('programs', 'programs.id', '=', 'dean_approvals.program_id')
            ->orderByRaw("dean_approvals.status = 'pending' desc")->orderByDesc('dean_approvals.created_at')->orderByDesc('dean_approvals.id') // records saved in the same second keep one order on every page
            ->select(['dean_approvals.*', 'r.name as requested_by_name', 'd.name as decided_by_name', 'programs.code as program'])
            ->paginate(10);
        $page->through(fn ($row) => [...(array) $row, 'placement_ids' => null,
            'type_label' => DeanApprovals::TYPES[$row->type] ?? self::OLD_TYPES[$row->type] ?? $row->type,
            'requested_by_name' => PersonName::format($row->requested_by_name), 'decided_by_name' => PersonName::format($row->decided_by_name),
            'has_file' => (bool) $this->documentFor($row), 'record' => $this->record($row), 'files' => $this->files($row->id),
            'can_resend' => $row->status === 'returned' && ! $this->superseded($row)]);
        $counts = $base()->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status');

        return response()->json([...$page->toArray(), 'counts' => $counts, 'types' => DeanApprovals::TYPES], headers: ['Cache-Control' => 'no-store']);
    }

    /** What the request is about, for the dean to see without leaving the page. */
    private function record(object $row): ?array
    {
        if ($row->type === 'moa' && $row->moa_id) {
            $moa = Moa::with(['hostEstablishment:id,name', 'programs:id,code'])->find($row->moa_id);

            return $moa ? ['kind' => 'moa', 'reference' => $moa->reference_number, 'company' => $moa->hostEstablishment?->name,
                'effective_on' => $moa->effective_on?->toDateString(), 'expires_on' => $moa->expires_on?->toDateString(),
                'programs' => $moa->programs->pluck('code')->all(), 'status' => $moa->status->value] : null;
        }
        if ($row->type === 'endorsement' && $row->endorsement_id) {
            $letter = Endorsement::with(['hostEstablishment:id,name', 'students.student.user'])->find($row->endorsement_id);

            return $letter ? ['kind' => 'endorsement', 'company' => $letter->hostEstablishment?->name, 'received_on' => $letter->received_on?->toDateString(),
                'students' => $letter->students->map(fn ($s) => ['name' => PersonName::format($s->student?->user?->name), 'student_number' => $s->student?->student_number])->values()] : null;
        }
        if ($row->type === 'placement_list') {
            $ids = json_decode((string) $row->placement_ids, true) ?: [];
            $term = $row->academic_term_id ? AcademicTerm::find($row->academic_term_id) : null;

            return ['kind' => 'placement_list', 'term' => $term ? AcademicCalendar::label($term, true) : null,
                'placements' => DB::table('placements')->whereIn('placements.id', $ids)
                    ->join('student_enrollments as e', 'e.id', '=', 'placements.student_enrollment_id')->join('students as s', 's.id', '=', 'e.student_id')
                    ->join('users as u', 'u.id', '=', 's.user_id')->join('host_establishments as h', 'h.id', '=', 'placements.host_establishment_id')
                    ->orderBy('u.name')->get(['u.name', 's.student_number', 'h.name as company', 'placements.starts_on'])
                    ->map(fn ($p) => ['name' => PersonName::format($p->name), 'student_number' => $p->student_number, 'company' => $p->company, 'starts_on' => $p->starts_on])];
        }

        return null;
    }

    /** Coordinator: what can be sent now (agreements waiting or returned; semesters with placements not yet approved). */
    public function options(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $programs = $this->programs($request->user());
        $moas = SyntheticData::shared($request, Moa::query(), 'moas.is_synthetic')->whereNull('archived_at')
            ->whereIn('status', ['draft', 'pending_signature'])->whereNotNull('document_id')
            ->whereHas('programs', fn ($q) => $q->whereIn('programs.id', $programs))
            ->whereNotIn('id', DB::table('dean_approvals')->where('status', 'pending')->whereNotNull('moa_id')->select('moa_id'))
            ->with('hostEstablishment:id,name')->get()
            ->map(fn ($m) => ['id' => $m->id, 'label' => $m->reference_number.' · '.$m->hostEstablishment?->name]);
        $terms = DB::table('placements')->where('placements.status', 'approved')
            ->join('student_enrollments as e', 'e.id', '=', 'placements.student_enrollment_id')->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->whereIn('pt.program_id', $programs)->where('e.is_synthetic', SyntheticData::testView($request))
            ->selectRaw('pt.program_id, pt.academic_term_id, count(*) as n')->groupBy('pt.program_id', 'pt.academic_term_id')->get()
            ->map(function ($r) {
                $term = AcademicTerm::find($r->academic_term_id);

                return ['program_id' => $r->program_id, 'academic_term_id' => $r->academic_term_id, 'placements' => $r->n,
                    'label' => DB::table('programs')->where('id', $r->program_id)->value('code').' · '.($term ? AcademicCalendar::label($term, true) : '')];
            });

        $programList = DB::table('programs')->whereIn('id', $programs)->orderByRaw(Program::DISPLAY_ORDER)->get(['id', 'code']);

        return response()->json(['moas' => $moas->values(), 'terms' => $terms->values(), 'programs' => $programList]);
    }

    /** Coordinator: send a placement list, or re-send an agreement. (Letters are sent automatically on upload.) */
    public function store(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $programs = $this->programs($request->user());
        $data = $request->validate([
            'type' => ['required', 'in:moa,document'], // placement lists: Final Placement List
            'title' => ['required_if:type,document', 'nullable', 'string', 'max:255'],
            'moa_id' => ['required_if:type,moa', 'nullable', 'integer'],
            'program_id' => ['required_if:type,placement_list', 'nullable', 'integer'],
            'academic_term_id' => ['required_if:type,placement_list', 'nullable', 'integer'],
            'note' => ['nullable', 'string', 'max:2000'],
            'file' => ['required_if:type,placement_list', 'nullable', 'file', 'mimes:'.self::LIST_TYPES, 'max:10240'],
            'supporting' => ['required_if:type,document', 'nullable', 'array', 'max:5'], 'supporting.*' => ['file', 'mimes:'.self::SUPPORTING_TYPES, 'max:10240'],
        ], ['file.required_if' => 'Upload the placement list file (PDF, Excel or photo).', 'title.required_if' => 'Type what you are sending.',
            'supporting.required_if' => 'Attach at least one file.']);
        if ($data['type'] === 'document') {
            // A document the coordinator names: it goes to the dean of the coordinator's program.
            $programId = $data['program_id'] ?? ($programs->count() === 1 ? $programs->first() : null);
            abort_unless($programId, 422, 'Choose the program this document is for.');
            abort_unless($programs->contains((int) $programId), 403);
            $id = DeanApprovals::send($request->user(), 'document', (int) $programId, trim($data['title']),
                trim($data['note'] ?? '') ?: 'Please review the attached files.');
        } elseif ($data['type'] === 'moa') {
            $moa = Moa::whereHas('programs', fn ($q) => $q->whereIn('programs.id', $programs))->findOrFail($data['moa_id']);
            $id = DeanApprovals::sendAgreement($request->user(), $moa);
        } else {
            abort_unless($programs->contains((int) $data['program_id']), 403);
            // Approved placements of that program and term that are not started and not already in a list.
            $listed = DB::table('dean_approvals')->where('type', 'placement_list')->whereIn('status', ['pending', 'approved'])->pluck('placement_ids')
                ->flatMap(fn ($j) => json_decode((string) $j, true) ?: [])->all();
            $placements = DB::table('placements')->where('placements.status', 'approved')
                ->join('student_enrollments as e', 'e.id', '=', 'placements.student_enrollment_id')->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
                ->where('pt.program_id', $data['program_id'])->where('pt.academic_term_id', $data['academic_term_id'])
                ->where('e.is_synthetic', SyntheticData::testView($request))
                ->whereNotIn('placements.id', $listed)->pluck('placements.id')->all();
            abort_if($placements === [], 422, 'There is no new approved placement in that semester to send.');
            $term = AcademicTerm::findOrFail($data['academic_term_id']);
            abort_unless(DeanApprovals::hasDean((int) $data['program_id']), 422, 'No dean is assigned to this program, so nothing needs approval.');
            $list = $this->storeFile($request, $request->file('file'), SyntheticData::savingAsTest());
            $id = DeanApprovals::send($request->user(), 'placement_list', (int) $data['program_id'],
                'Placement list: '.count($placements).' '.(count($placements) === 1 ? 'student' : 'students').' · '.AcademicCalendar::label($term),
                trim($data['note'] ?? '') ?: 'Please approve these placements so their deployment can start.',
                ['academic_term_id' => $term->id, 'placement_ids' => $placements], $list->id);
            $id && $this->attach($id, $list->id, 'list', $request->user()->id);
        }
        abort_unless($id, 422, 'No dean is assigned to this program, so nothing needs approval.');
        foreach ($request->file('supporting', []) as $file) {
            $this->attach($id, $this->storeFile($request, $file, (bool) DB::table('dean_approvals')->where('id', $id)->value('is_synthetic'))->id, 'supporting', $request->user()->id);
        }

        return response()->json(['id' => $id], 201);
    }

    /** Dean: approve, or return with a note saying what is needed. */
    public function decide(Request $request, int $approval)
    {
        abort_unless($request->user()->role === Role::Dean, 403);
        $programs = $this->programs($request->user());
        $data = $request->validate(['decision' => ['required', 'in:approved,returned'], 'note' => ['nullable', 'string', 'max:2000', 'required_if:decision,returned'],
            'signed_file' => ['nullable', 'prohibited_unless:decision,approved', 'file', 'max:10240']]);
        $peek = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $programs)->first();
        abort_unless($peek, 404);
        if ($request->hasFile('signed_file')) {
            $request->validate(['signed_file' => ['mimes:'.self::mainTypes($peek->type)]]);
        }
        $signed = $request->hasFile('signed_file') && $peek->status === 'pending' ? $this->storeFile($request, $request->file('signed_file'), (bool) $peek->is_synthetic) : null;
        [$row, $effect] = DB::transaction(function () use ($request, $approval, $programs, $data, $signed) {
            $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $programs)->lockForUpdate()->first();
            abort_unless($row, 404);
            abort_unless($row->status === 'pending', 409, 'This request was already decided.');
            if ($signed) {
                // The signed copy becomes the official file; the one it replaces is kept.
                $this->attach($row->id, $signed->id, 'signed', $request->user()->id);
                $this->replaceRecordFile($row, $signed->id, $request->user()->id);
            }
            DB::table('dean_approvals')->where('id', $approval)->update(['status' => $data['decision'], 'decided_by' => $request->user()->id,
                'dean_note' => isset($data['note']) ? trim($data['note']) : null, 'decided_at' => now(), 'updated_at' => now(),
                // An approval carries the Dean's saved signature (the version in use today) onto the approval slip.
                'dean_signature_id' => $data['decision'] === 'approved' ? Signatures::current($request->user())?->id : null]);
            $effect = DeanApprovals::apply($row, $data['decision']);
            Audit::record($request->user(), 'dean_approval.'.$data['decision'], $request->user(), ['dean_approval_id' => $approval, 'note' => $data['note'] ?? null, 'effect' => $effect], (int) $row->program_id);

            return [$row, $effect];
        });
        User::find($row->requested_by)?->notify(new PortalNotification(
            $data['decision'] === 'approved' ? 'The dean approved: '.$row->title : 'The dean returned: '.$row->title,
            trim(($data['decision'] === 'returned' ? 'Note: '.trim($data['note']).'. ' : '').($effect ?? '')) ?: 'Open Dean Approvals for details.',
            ['url' => '/coordinator/dean-approvals']));

        return response()->json(['effect' => $effect]);
    }

    /** Coordinator: take back a request the dean has not decided yet (an agreement or letter goes back to waiting). */
    public function destroy(Request $request, int $approval)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $this->programs($request->user()))->first();
        abort_unless($row, 404);
        abort_unless($row->status === 'pending', 409, 'Only a request the dean has not decided can be withdrawn.');
        abort_if($row->type === 'endorsement', 422, 'An endorsement letter waits for the dean until it is approved or returned.');
        DB::table('dean_approvals')->where('id', $approval)->delete();
        Audit::record($request->user(), 'dean_approval.withdrawn', $request->user(), ['dean_approval_id' => $approval, 'title' => $row->title], (int) $row->program_id);

        return response()->noContent();
    }

    private function documentFor(object $row): ?Document
    {
        $id = DB::table('dean_approval_files')->where('dean_approval_id', $row->id)->where('kind', 'signed')->orderByDesc('id')->value('document_id')
            ?? $row->document_id
            ?? ($row->moa_id ? DB::table('moas')->where('id', $row->moa_id)->value('document_id') : null)
            ?? ($row->endorsement_id ? DB::table('endorsements')->where('id', $row->endorsement_id)->value('document_id') : null);

        return $id ? Document::find($id) : null;
    }

    public function file(Request $request, int $approval)
    {
        $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $this->programs($request->user()))->first();
        $document = $row ? $this->documentFor($row) : null;
        abort_unless($document && Storage::disk($document->disk)->exists($document->path), 404);

        return Storage::disk($document->disk)->response($document->path, $document->original_name,
            ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff', 'Content-Type' => $document->mime_type], 'inline');
    }

    /** The approval slip: a generated PDF with the Dean's saved signature. Same access as the approved file. */
    public function slip(Request $request, int $approval)
    {
        $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $this->programs($request->user()))->first();
        abort_unless($row && $row->status === 'approved', 404);
        $document = $this->documentFor($row);
        $fingerprint = $document && Storage::disk($document->disk)->exists($document->path)
            ? hash('sha256', (string) Storage::disk($document->disk)->get($document->path)) : null;
        $decided = $row->decided_at ? CarbonImmutable::parse($row->decided_at)->setTimezone(config('internmatch.timezone', 'Asia/Manila'))->format('F j, Y g:i A') : null;

        return ApprovalSlip::response('Dean Approval Slip', [
            'Request' => $row->title,
            'Kind' => DeanApprovals::TYPES[$row->type] ?? self::OLD_TYPES[$row->type] ?? $row->type,
            'Program' => Program::whereKey($row->program_id)->value('code'),
            'Sent by' => User::withTrashed()->whereKey($row->requested_by)->value('name'),
            'Approved file' => $document?->original_name,
            'SHA-256 fingerprint' => $fingerprint,
            'Approved on' => $decided,
            'Reference no.' => 'DA-'.str_pad((string) $row->id, 6, '0', STR_PAD_LEFT),
        ], (string) User::withTrashed()->whereKey($row->decided_by)->value('name'), $decided, $row->dean_signature_id ? (int) $row->dean_signature_id : null,
            (bool) $row->is_synthetic, 'Dean Approval Slip DA-'.$row->id);
    }

    private const LIST_TYPES = 'pdf,xlsx,xls,csv,jpg,jpeg,png';

    private const SUPPORTING_TYPES = 'pdf,jpg,jpeg,png,doc,docx,xlsx,xls';

    /** File types allowed for the request's main file (signed or corrected copy). */
    private static function mainTypes(string $type): string
    {
        return match ($type) {
            'moa' => 'pdf',
            'endorsement' => 'pdf,jpg,jpeg,png',
            'document' => self::SUPPORTING_TYPES,
            default => self::LIST_TYPES,
        };
    }

    private function storeFile(Request $request, UploadedFile $file, bool $synthetic): Document
    {
        $path = $file->store('dean-approvals', 'local');
        abort_unless(is_string($path), 503, 'The file could not be stored. Please try again.');

        return Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path,
            'original_name' => mb_substr(basename($file->getClientOriginalName()), 0, 255), 'mime_type' => $file->getMimeType(),
            'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath()), 'is_synthetic' => $synthetic]);
    }

    /** A returned request already followed by a newer one for the same record (or resent here). */
    private function superseded(object $row): bool
    {
        if ($row->resent_as !== null) {
            return true;
        }
        $column = $row->type === 'moa' ? 'moa_id' : ($row->type === 'endorsement' ? 'endorsement_id' : null);

        return $column && $row->$column
            && DB::table('dean_approvals')->where($column, $row->$column)->where('id', '>', $row->id)->whereIn('status', ['pending', 'approved'])->exists();
    }

    private function attach(int $approvalId, int $documentId, string $kind, int $userId): void
    {
        DB::table('dean_approval_files')->insert(['dean_approval_id' => $approvalId, 'document_id' => $documentId, 'kind' => $kind,
            'uploaded_by' => $userId, 'created_at' => now(), 'updated_at' => now()]);
    }

    /** @return list<array<string, mixed>> */
    private function files(int $approvalId): array
    {
        return DB::table('dean_approval_files as f')->where('f.dean_approval_id', $approvalId)
            ->join('documents as d', 'd.id', '=', 'f.document_id')->leftJoin('users as u', 'u.id', '=', 'f.uploaded_by')
            ->orderBy('f.id')->get(['f.id', 'f.kind', 'd.original_name', 'u.name as uploaded_by', 'f.created_at'])
            ->map(fn ($f) => ['id' => $f->id, 'kind' => $f->kind, 'name' => $f->original_name,
                'uploaded_by' => PersonName::format($f->uploaded_by), 'created_at' => $f->created_at])->all();
    }

    /** A signed or corrected agreement or letter becomes the record's file; the earlier file is kept. */
    private function replaceRecordFile(object $row, int $documentId, int $userId): void
    {
        if ($row->type === 'moa' && $row->moa_id) {
            $previous = DB::table('moas')->where('id', $row->moa_id)->value('document_id');
            if ($previous && $previous !== $documentId) {
                DB::table('moa_document_versions')->insert(['moa_id' => $row->moa_id, 'document_id' => $previous, 'replaced_by' => $userId,
                    'replaced_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
            }
            DB::table('moas')->where('id', $row->moa_id)->update(['document_id' => $documentId, 'updated_at' => now()]);
        } elseif ($row->type === 'endorsement' && $row->endorsement_id) {
            $previous = DB::table('endorsements')->where('id', $row->endorsement_id)->value('document_id');
            if ($previous && $previous !== $documentId) {
                $this->attach($row->id, $previous, 'replaced', $userId);
            }
            DB::table('endorsements')->where('id', $row->endorsement_id)->update(['document_id' => $documentId, 'updated_at' => now()]);
        }
    }

    /** Coordinator: add supporting files to a request the dean has not decided yet (up to 10 in all). */
    public function addFiles(Request $request, int $approval)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $this->programs($request->user()))->first();
        abort_unless($row, 404);
        abort_unless($row->status === 'pending', 409, 'Files can be added only while the dean has not decided.');
        $request->validate(['supporting' => ['required', 'array', 'min:1', 'max:5'], 'supporting.*' => ['file', 'mimes:'.self::SUPPORTING_TYPES, 'max:10240']]);
        $count = DB::table('dean_approval_files')->where('dean_approval_id', $row->id)->where('kind', 'supporting')->count();
        abort_if($count + count($request->file('supporting')) > 10, 422, 'A request can have up to 10 supporting files.');
        foreach ($request->file('supporting') as $file) {
            $this->attach($row->id, $this->storeFile($request, $file, (bool) $row->is_synthetic)->id, 'supporting', $request->user()->id);
        }
        Audit::record($request->user(), 'dean_approval.files_added', $request->user(), ['dean_approval_id' => $row->id, 'count' => count($request->file('supporting'))], (int) $row->program_id);

        return response()->json(['files' => $this->files($row->id)], 201);
    }

    /** Coordinator: send a returned request back to the dean with the corrected file, in one step. */
    public function resend(Request $request, int $approval)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $this->programs($request->user()))->first();
        abort_unless($row, 404);
        abort_unless($row->status === 'returned', 409, 'Only a request the dean returned can be sent again.');
        abort_if($this->superseded($row), 409, 'This request was already sent again.');
        abort_unless(in_array($row->type, ['moa', 'endorsement', 'placement_list', 'document'], true), 422, 'This kind of request cannot be sent again.');
        $data = $request->validate(['file' => ['required', 'file', 'mimes:'.self::mainTypes($row->type), 'max:10240'], 'note' => ['nullable', 'string', 'max:2000']],
            ['file.required' => 'Upload the corrected file.']);
        $document = $this->storeFile($request, $request->file('file'), (bool) $row->is_synthetic);
        $user = $request->user();
        $newId = DB::transaction(function () use ($row, $document, $user, $data) {
            DB::table('dean_approvals')->where('id', $row->id)->lockForUpdate()->first();
            if ($row->type === 'moa') {
                $moa = Moa::findOrFail($row->moa_id);
                abort_unless(in_array($moa->status->value, ['draft', 'pending_signature'], true), 409, 'This agreement is no longer waiting for the dean.');
                $this->replaceRecordFile($row, $document->id, $user->id);
                $id = DeanApprovals::sendAgreement($user, $moa->fresh());
            } elseif ($row->type === 'endorsement') {
                $this->replaceRecordFile($row, $document->id, $user->id);
                DeanApprovals::sendLetter($user, Endorsement::findOrFail($row->endorsement_id));
                $id = DB::table('dean_approvals')->where('endorsement_id', $row->endorsement_id)->where('status', 'pending')->orderByDesc('id')->value('id');
            } elseif ($row->type === 'document') {
                $id = DeanApprovals::send($user, 'document', (int) $row->program_id, $row->title,
                    trim($data['note'] ?? '') ?: $row->details, ['is_synthetic' => (bool) $row->is_synthetic]);
            } else {
                $listed = DB::table('dean_approvals')->where('type', 'placement_list')->whereIn('status', ['pending', 'approved'])->pluck('placement_ids')
                    ->flatMap(fn ($j) => json_decode((string) $j, true) ?: [])->all();
                $ids = DB::table('placements')->whereIn('id', json_decode((string) $row->placement_ids, true) ?: [])
                    ->where('status', 'approved')->whereNotIn('id', $listed)->pluck('id')->all();
                abort_if($ids === [], 422, 'None of these placements is still waiting. Send a new placement list instead.');
                $term = AcademicTerm::find($row->academic_term_id);
                $id = DeanApprovals::send($user, 'placement_list', (int) $row->program_id,
                    'Placement list: '.count($ids).' '.(count($ids) === 1 ? 'student' : 'students').($term ? ' · '.AcademicCalendar::label($term) : ''),
                    trim($data['note'] ?? '') ?: 'Corrected placement list.',
                    ['academic_term_id' => $row->academic_term_id, 'placement_ids' => $ids, 'is_synthetic' => (bool) $row->is_synthetic], $document->id);
            }
            abort_unless($id, 422, 'No dean is assigned to this program, so nothing needs approval.');
            $this->attach($id, $document->id, 'corrected', $user->id);
            if (trim($data['note'] ?? '') !== '' && ! in_array($row->type, ['placement_list', 'document'], true)) {
                DB::table('dean_approvals')->where('id', $id)->update(['details' => trim($data['note']).' '.DB::table('dean_approvals')->where('id', $id)->value('details')]);
            }
            DB::table('dean_approvals')->where('id', $row->id)->update(['resent_as' => $id, 'updated_at' => now()]);
            Audit::record($user, 'dean_approval.resent', $user, ['dean_approval_id' => $row->id, 'new_request_id' => $id, 'document_id' => $document->id], (int) $row->program_id);

            return $id;
        });

        return response()->json(['id' => $newId], 201);
    }

    /** One file of a request (dean or coordinator of the program). */
    public function attachment(Request $request, int $file)
    {
        $item = DB::table('dean_approval_files as f')->join('dean_approvals as a', 'a.id', '=', 'f.dean_approval_id')
            ->where('f.id', $file)->whereIn('a.program_id', $this->programs($request->user()))->first(['f.document_id']);
        $document = $item ? Document::find($item->document_id) : null;
        abort_unless($document && Storage::disk($document->disk)->exists($document->path), 404);

        return Storage::disk($document->disk)->response($document->path, $document->original_name,
            ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff', 'Content-Type' => $document->mime_type], 'inline');
    }
}
