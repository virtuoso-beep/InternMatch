<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\Document;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Services\AgreementPdfScan;
use App\Services\Audit;
use App\Services\DeanApprovals;
use App\Services\HostAccess;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Throwable;

class MoaController extends Controller
{
    private function query(Request $request)
    {
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Admin, Role::Coordinator, Role::Supervisor], true), 403);
        $query = Moa::whereIn('host_establishment_id', HostAccess::query($user)->select('id'));
        if ($user->role === Role::Coordinator) {
            $query->whereHas('programs', fn ($programs) => $programs->whereIn('programs.id', $user->programs()->select('programs.id')));
        }

        return $query;
    }

    private function authorizeEdit(Request $request, Moa $moa): void
    {
        // The agreement is between the university and the company and is recorded by the university:
        // an HTE supervisor can view and download their company's agreement, but not add or change one.
        abort_if($request->user()->role === Role::Supervisor, 403, "Agreements are recorded by the practicum coordinator. You can view and download your company's agreement.");
        if ($request->user()->role === Role::Coordinator) {
            HostAccess::authorizePrograms($request->user(), $moa->programs()->pluck('programs.id')->all());
        }
    }

    public function index(Request $request)
    {
        // Tabs and search apply to every agreement in scope, not one page. The status is computed from the dates
        // (pending, active, expiring, expired), so the list is filtered here and then split into pages.
        $filters = $request->validate(['status' => ['nullable', 'in:pending,active,expiring,expired,terminated,no_document'], 'search' => ['nullable', 'string', 'max:100']]);
        $search = trim($filters['search'] ?? '');
        $all = SyntheticData::shared($request, $this->query($request), 'moas.is_synthetic')
            // ?archived=1: the Archive view (archived records only); otherwise archived ones are left out unless include_archived.
            ->when($request->boolean('archived'), fn ($query) => $query->whereNotNull('archived_at'))
            ->when(! $request->boolean('archived') && ! $request->boolean('include_archived'), fn ($query) => $query->whereNull('archived_at'))
            ->when($search !== '', fn ($q) => $q->where(fn ($q) => $q->where('reference_number', 'like', "%{$search}%")
                ->orWhereHas('hostEstablishment', fn ($h) => $h->where('name', 'like', "%{$search}%"))))
            ->with(['hostEstablishment:id,name', 'programs:id,code', 'document'])->withCount('documentVersions')->latest()->get();
        $counts = ['all' => $all->count(), 'no_document' => $all->whereNull('document')->count()]
            + $all->countBy(fn ($moa) => $moa->lifecycle_status)->all();
        $status = $filters['status'] ?? null;
        $rows = (match (true) {
            $status === 'no_document' => $all->whereNull('document'),
            $status !== null => $all->filter(fn ($moa) => $moa->lifecycle_status === $status),
            default => $all,
        })->values();
        $page = max(1, (int) $request->query('page', 1));
        $pageRows = $rows->forPage($page, 30)->values();
        // The Dean's latest approval of each agreement, so the coordinator can open the approval slip.
        $slips = DB::table('dean_approvals')->where('type', 'moa')->where('status', 'approved')
            ->whereIn('moa_id', $pageRows->pluck('id'))->orderBy('id')->pluck('id', 'moa_id');
        $pageRows->each(fn ($moa) => $moa->setAttribute('dean_approval_id', $slips[$moa->id] ?? null));
        $paginator = new LengthAwarePaginator($pageRows, $rows->count(), 30, $page);

        return response()->json([...$paginator->toArray(), 'counts' => $counts], headers: ['Cache-Control' => 'no-store']);
    }

    public function save(Request $request, ?int $moa = null)
    {
        $existing = $moa === null ? null : $this->query($request)->findOrFail($moa);
        if ($existing) {
            $this->authorizeEdit($request, $existing);
        }
        $user = $request->user();
        abort_unless(in_array($user->role, [Role::Admin, Role::Coordinator], true), 403, "Agreements are recorded by the practicum coordinator. You can view and download your company's agreement.");
        $data = $request->validate([
            'host_establishment_id' => ['required', 'integer'], 'reference_number' => ['required', 'string', 'max:80', Rule::unique('moas')->ignore($existing?->id)],
            'status' => ['required', Rule::in(['draft', 'pending_signature', 'active', 'expired', 'terminated'])],
            'effective_on' => ['required_if:status,active', 'nullable', 'date_format:Y-m-d'],
            'expires_on' => ['required_if:status,active', 'nullable', 'date_format:Y-m-d', 'after_or_equal:effective_on'],
            // Spec §5: every agreement lists the programs it covers; there is no "covers everything" option.
            'program_ids' => ['required', 'array', 'min:1', 'max:100'],
            'program_ids.*' => ['required', 'integer', 'distinct', 'exists:programs,id'], 'notes' => ['nullable', 'string', 'max:10000'],
            'max_interns_per_term' => ['prohibited'], 'document_id' => ['prohibited'],
            // Add agreement: the signed PDF comes with the details in the same request (never on an edit here).
            'file' => [$existing ? 'prohibited' : 'nullable', 'file', 'mimes:pdf', 'max:10240'],
        ]);
        $host = HostAccess::query($user)->findOrFail($data['host_establishment_id']);
        abort_if($host->archived_at !== null || $existing?->archived_at !== null, 409, 'Restore the archived record before changing it.');
        abort_if($existing && $existing->host_establishment_id !== $host->id, 422, 'An agreement cannot be moved to another host.');
        HostAccess::authorizePrograms($user, $data['program_ids']);
        // A coordinator recording an agreement as active: it waits for the Dean's approval (when the program has a Dean),
        // saved as "pending signature" and sent to the Dean; the Dean's approval makes it Active.
        $waitDean = $user->role === Role::Coordinator && $data['status'] === 'active' && $existing?->status?->value !== 'active'
            && ! ($existing && DeanApprovals::moaApproved($existing->id))
            && collect($data['program_ids'])->contains(fn ($id) => DeanApprovals::hasDean((int) $id));
        if ($waitDean) {
            $data['status'] = 'pending_signature';
        }
        $file = $request->file('file');
        $path = $file ? $file->store('agreements', 'local') : null;
        abort_if($file && ! is_string($path), 503, 'Unable to store the document.');
        try {
            $record = DB::transaction(function () use ($request, $host, $existing, $data, $file, $path) {
                HostEstablishment::whereKey($host->id)->lockForUpdate()->firstOrFail();
                $record = $existing ? Moa::whereKey($existing->id)->lockForUpdate()->firstOrFail() : new Moa;
                // Spec §5: only one MOA per establishment may be active at a time; a renewal starts after the current one ends.
                if ($data['status'] === 'active') {
                    // Only agreements of the same data mode: a test agreement never blocks a real one.
                    $clash = Moa::where('host_establishment_id', $host->id)->where('status', 'active')
                        ->where('is_synthetic', $record->exists ? (bool) $record->is_synthetic : SyntheticData::savingAsTest())
                        ->when($record->exists, fn ($query) => $query->whereKeyNot($record->id))
                        ->whereDate('effective_on', '<=', $data['expires_on'])->whereDate('expires_on', '>=', $data['effective_on'])->first();
                    abort_if($clash, 422, 'This establishment already has an active agreement ('.$clash?->reference_number.') for these dates. Enter a renewal that starts after it ends.');
                }
                if ($record->exists) {
                    $this->authorizeEdit($request, $record);
                    if ($record->placements()->exists()) {
                        $oldPrograms = $record->programs()->pluck('programs.id')->sort()->values()->all();
                        $newPrograms = collect($data['program_ids'])->map(fn ($id) => (int) $id)->sort()->values()->all();
                        abort_if($oldPrograms !== $newPrograms
                            || $record->reference_number !== $data['reference_number']
                            || $record->effective_on?->toDateString() !== ($data['effective_on'] ?? null)
                            || $record->expires_on?->toDateString() !== ($data['expires_on'] ?? null), 409, 'An agreement used by placements retains its original coverage and dates. Register a new agreement for changes.');
                    }
                }
                if ($file) {
                    $document = Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path, 'original_name' => $file->getClientOriginalName(), 'mime_type' => $file->getMimeType(), 'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath())]);
                    $record->document_id = $document->id;
                }
                abort_if($data['status'] === 'active' && ! $record->document_id, 422, 'Attach the executed agreement document before recording active status.');
                $record->fill(collect($data)->except(['program_ids', 'file'])->all() + ['is_institution_wide' => false])->save();
                $record->programs()->sync($data['program_ids']);
                Audit::record($request->user(), 'moa.saved', $record, ['status' => $data['status'], 'program_ids' => $data['program_ids']], count($data['program_ids']) === 1 ? $data['program_ids'][0] : null);

                return $record;
            });
        } catch (Throwable $exception) {
            if ($path) {
                Storage::disk('local')->delete($path);
            }
            throw $exception;
        }

        if ($waitDean) {
            DeanApprovals::sendAgreement($user, $record->fresh());
        }

        return response()->json(['data' => $record->load(['programs', 'document']), 'waiting_for_dean' => $waitDean], $existing ? 200 : 201);
    }

    public function upload(Request $request, int $moa)
    {
        $record = $this->query($request)->findOrFail($moa);
        $this->authorizeEdit($request, $record);
        $request->validate(['file' => ['required', 'file', 'mimes:pdf', 'max:10240']]);
        $file = $request->file('file');
        $path = $file->store('agreements', 'local');
        abort_unless(is_string($path), 503, 'Unable to store the document.');
        try {
            DB::transaction(function () use ($request, $record, $file, $path) {
                HostEstablishment::whereKey($record->host_establishment_id)->lockForUpdate()->firstOrFail();
                $current = Moa::whereKey($record->id)->lockForUpdate()->firstOrFail();
                $this->authorizeEdit($request, $current);
                abort_if($current->status->value === 'active' || $current->placements()->exists(), 409, 'Create a new agreement record to replace an executed document used by placements.');
                $document = Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path, 'original_name' => $file->getClientOriginalName(), 'mime_type' => $file->getMimeType(), 'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath())]);
                $current->update(['document_id' => $document->id]);
                Audit::record($request->user(), 'moa.document_uploaded', $current, ['document_id' => $document->id]);
            });
        } catch (Throwable $exception) {
            Storage::disk('local')->delete($path);
            throw $exception;
        }

        return response()->json(['data' => $record->fresh()->load('document')]);
    }

    /** Add agreement → the PDF is read and the details found are returned for the coordinator to check. Nothing is saved. */
    public function scan(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Admin, Role::Coordinator], true), 403);
        $request->validate(['file' => ['required', 'file', 'mimes:pdf', 'max:10240']]);

        return response()->json(['data' => AgreementPdfScan::scan($request->user(), $request->file('file')->getRealPath(), SyntheticData::testView($request))]);
    }

    /**
     * Edit agreement → replace the file with a corrected one. Allowed also for an active agreement or one used by
     * placements; the file it had until now is kept as an earlier version (who replaced it and when), never deleted.
     */
    public function replaceDocument(Request $request, int $moa)
    {
        $record = $this->query($request)->findOrFail($moa);
        $this->authorizeEdit($request, $record);
        abort_if($record->archived_at !== null, 409, 'Restore the agreement before changing its file.');
        $request->validate(['file' => ['required', 'file', 'mimes:pdf', 'max:10240']]);
        $file = $request->file('file');
        $path = $file->store('agreements', 'local');
        abort_unless(is_string($path), 503, 'Unable to store the document.');
        try {
            DB::transaction(function () use ($request, $record, $file, $path) {
                $current = Moa::whereKey($record->id)->lockForUpdate()->firstOrFail();
                $this->authorizeEdit($request, $current);
                $document = Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path, 'original_name' => $file->getClientOriginalName(), 'mime_type' => $file->getMimeType(), 'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath())]);
                $previous = $current->document_id;
                if ($previous) {
                    DB::table('moa_document_versions')->insert(['moa_id' => $current->id, 'document_id' => $previous, 'replaced_by' => $request->user()->id,
                        'replaced_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
                }
                $current->update(['document_id' => $document->id]);
                Audit::record($request->user(), $previous ? 'moa.document_replaced' : 'moa.document_uploaded', $current, ['document_id' => $document->id, 'previous_document_id' => $previous]);
            });
        } catch (Throwable $exception) {
            Storage::disk('local')->delete($path);
            throw $exception;
        }

        return response()->json(['data' => $record->fresh()->load('document')->loadCount('documentVersions')]);
    }

    /** The agreement's earlier files, newest first: name, when it was replaced and by whom. */
    public function versions(Request $request, int $moa)
    {
        $record = $this->query($request)->findOrFail($moa);
        $names = DB::table('users')->whereIn('id', DB::table('moa_document_versions')->where('moa_id', $record->id)->select('replaced_by'))->pluck('name', 'id');

        return response()->json(['data' => $record->documentVersions()->get(['documents.id', 'documents.original_name', 'documents.mime_type', 'documents.size_bytes', 'documents.created_at'])
            ->map(fn (Document $d) => ['id' => $d->id, 'original_name' => $d->original_name, 'mime_type' => $d->mime_type, 'size_bytes' => $d->size_bytes,
                'uploaded_at' => $d->created_at?->toIso8601String(), 'replaced_at' => (string) $d->pivot->replaced_at, 'replaced_by' => $names[$d->pivot->replaced_by] ?? null])]);
    }

    public function downloadVersion(Request $request, int $moa, int $document)
    {
        $record = $this->query($request)->findOrFail($moa);
        $file = $record->documentVersions()->whereKey($document)->firstOrFail();
        abort_unless(Storage::disk($file->disk)->exists($file->path), 404);

        return Storage::disk($file->disk)->download($file->path, $file->original_name, ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff']);
    }

    public function download(Request $request, int $moa)
    {
        $record = $this->query($request)->findOrFail($moa);
        $document = $record->document;
        abort_unless($document && Storage::disk($document->disk)->exists($document->path), 404);
        $headers = ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff'];
        // ?inline=1 shows a stored PDF inside the agreement window (same site only); other files always download.
        if ($request->boolean('inline') && $document->mime_type === 'application/pdf') {
            return Storage::disk($document->disk)->response($document->path, $document->original_name,
                [...$headers, 'Content-Type' => 'application/pdf', 'X-Frame-Options' => 'SAMEORIGIN'], 'inline');
        }

        return Storage::disk($document->disk)->download($document->path, $document->original_name, $headers);
    }
}
