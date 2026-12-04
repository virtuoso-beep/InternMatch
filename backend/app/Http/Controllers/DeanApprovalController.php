<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Document;
use App\Models\Endorsement;
use App\Models\Moa;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Services\Audit;
use App\Services\DeanApprovals;
use App\Support\AcademicCalendar;
use App\Support\PersonName;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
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
        $base = fn () => SyntheticData::hide($request, DB::table('dean_approvals')->whereIn('dean_approvals.program_id', $programs), 'dean_approvals.is_synthetic');
        $page = $base()->when(($data['status'] ?? 'pending') !== 'all', fn ($q) => $q->where('dean_approvals.status', $data['status'] ?? 'pending'))
            ->leftJoin('users as r', 'r.id', '=', 'dean_approvals.requested_by')->leftJoin('users as d', 'd.id', '=', 'dean_approvals.decided_by')
            ->leftJoin('programs', 'programs.id', '=', 'dean_approvals.program_id')
            ->orderByRaw("dean_approvals.status = 'pending' desc")->orderByDesc('dean_approvals.created_at')
            ->select(['dean_approvals.*', 'r.name as requested_by_name', 'd.name as decided_by_name', 'programs.code as program'])
            ->paginate(10);
        $page->through(fn ($row) => [...(array) $row, 'placement_ids' => null,
            'type_label' => DeanApprovals::TYPES[$row->type] ?? self::OLD_TYPES[$row->type] ?? $row->type,
            'requested_by_name' => PersonName::format($row->requested_by_name), 'decided_by_name' => PersonName::format($row->decided_by_name),
            'has_file' => (bool) $this->documentFor($row), 'record' => $this->record($row)]);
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
        $moas = SyntheticData::hide($request, Moa::query(), 'moas.is_synthetic')->whereNull('archived_at')
            ->whereIn('status', ['draft', 'pending_signature'])->whereNotNull('document_id')
            ->whereHas('programs', fn ($q) => $q->whereIn('programs.id', $programs))
            ->whereNotIn('id', DB::table('dean_approvals')->where('status', 'pending')->whereNotNull('moa_id')->select('moa_id'))
            ->with('hostEstablishment:id,name')->get()
            ->map(fn ($m) => ['id' => $m->id, 'label' => $m->reference_number.' · '.$m->hostEstablishment?->name]);
        $terms = DB::table('placements')->where('placements.status', 'approved')
            ->join('student_enrollments as e', 'e.id', '=', 'placements.student_enrollment_id')->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->whereIn('pt.program_id', $programs)->when(SyntheticData::excluded($request), fn ($q) => $q->where('e.is_synthetic', false))
            ->selectRaw('pt.program_id, pt.academic_term_id, count(*) as n')->groupBy('pt.program_id', 'pt.academic_term_id')->get()
            ->map(function ($r) {
                $term = AcademicTerm::find($r->academic_term_id);

                return ['program_id' => $r->program_id, 'academic_term_id' => $r->academic_term_id, 'placements' => $r->n,
                    'label' => DB::table('programs')->where('id', $r->program_id)->value('code').' · '.($term ? AcademicCalendar::label($term, true) : '')];
            });

        return response()->json(['moas' => $moas->values(), 'terms' => $terms->values()]);
    }

    /** Coordinator: send a placement list, or re-send an agreement. (Letters are sent automatically on upload.) */
    public function store(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $programs = $this->programs($request->user());
        $data = $request->validate([
            'type' => ['required', 'in:moa,placement_list'],
            'moa_id' => ['required_if:type,moa', 'nullable', 'integer'],
            'program_id' => ['required_if:type,placement_list', 'nullable', 'integer'],
            'academic_term_id' => ['required_if:type,placement_list', 'nullable', 'integer'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);
        if ($data['type'] === 'moa') {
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
                ->when(SyntheticData::excluded($request), fn ($q) => $q->where('e.is_synthetic', false))
                ->whereNotIn('placements.id', $listed)->pluck('placements.id')->all();
            abort_if($placements === [], 422, 'There is no new approved placement in that semester to send.');
            $term = AcademicTerm::findOrFail($data['academic_term_id']);
            $id = DeanApprovals::send($request->user(), 'placement_list', (int) $data['program_id'],
                'Placement list: '.count($placements).' '.(count($placements) === 1 ? 'student' : 'students').' · '.AcademicCalendar::label($term),
                trim($data['note'] ?? '') ?: 'Please approve these placements so their deployment can start.',
                ['academic_term_id' => $term->id, 'placement_ids' => $placements]);
        }
        abort_unless($id, 422, 'No dean is assigned to this program, so nothing needs approval.');

        return response()->json(['id' => $id], 201);
    }

    /** Dean: approve, or return with a note saying what is needed. */
    public function decide(Request $request, int $approval)
    {
        abort_unless($request->user()->role === Role::Dean, 403);
        $programs = $this->programs($request->user());
        $data = $request->validate(['decision' => ['required', 'in:approved,returned'], 'note' => ['nullable', 'string', 'max:2000', 'required_if:decision,returned']]);
        [$row, $effect] = DB::transaction(function () use ($request, $approval, $programs, $data) {
            $row = DB::table('dean_approvals')->where('id', $approval)->whereIn('program_id', $programs)->lockForUpdate()->first();
            abort_unless($row, 404);
            abort_unless($row->status === 'pending', 409, 'This request was already decided.');
            DB::table('dean_approvals')->where('id', $approval)->update(['status' => $data['decision'], 'decided_by' => $request->user()->id,
                'dean_note' => isset($data['note']) ? trim($data['note']) : null, 'decided_at' => now(), 'updated_at' => now()]);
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
        $id = $row->document_id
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
}
