<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\InternshipPlaceProposal;
use App\Rules\PhilippinePhone;
use App\Services\OpportunityEligibility;
use App\Services\PlaceProposals;
use App\Services\StudentAccess;
use App\Support\PhoneNumber;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/** Student-proposed internship places (see PlaceProposals for the rules). */
class PlaceProposalController extends Controller
{
    private const FIELDS = [
        'company_name' => ['required', 'string', 'max:255'],
        'address' => ['required', 'string', 'max:255'],
        'city' => ['required', 'string', 'max:120'],
        'contact_name' => ['nullable', 'string', 'max:255'],
        'contact_email' => ['nullable', 'email', 'max:255'],
        'contact_phone' => ['nullable', 'string', 'max:20'],
        'role_description' => ['required', 'string', 'max:2000'],
        'how_found' => ['nullable', 'string', 'max:1000'],
        'attachment' => ['nullable', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:10240'],
    ];

    /** A proposal the current user may see: their own (student) or in their programs (coordinator). */
    private function proposal(Request $request, int $id): InternshipPlaceProposal
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator], true), 403);

        return InternshipPlaceProposal::whereIn('student_enrollment_id', StudentAccess::enrollments($request->user())->select('id'))
            ->with(['studentEnrollment.programTerm.program', 'studentEnrollment.programTerm.academicTerm', 'studentEnrollment.student.user', 'hostEstablishment'])
            ->findOrFail($id);
    }

    private function present(InternshipPlaceProposal $proposal, OpportunityEligibility $eligibility): array
    {
        $enrollment = $proposal->studentEnrollment;

        return $proposal->toArray() + [
            'has_attachment' => $proposal->attachment_path !== null,
            'student' => ['name' => $enrollment->student->user?->name, 'student_number' => $enrollment->student->student_number],
            'program' => $enrollment->programTerm->program->code, 'term' => $enrollment->programTerm->academicTerm->name,
            'host' => $proposal->hostEstablishment?->only(['id', 'name', 'city']),
            'progress' => PlaceProposals::progress($proposal, $eligibility),
        ];
    }

    private function fields(Request $request): array
    {
        if ($request->has('contact_phone')) {
            $request->merge(['contact_phone' => PhoneNumber::normalize($request->input('contact_phone'))]);
        }
        $data = $request->validate([...self::FIELDS, 'contact_phone' => [...self::FIELDS['contact_phone'], PhilippinePhone::any()]]);
        unset($data['attachment']);
        if ($request->hasFile('attachment')) {
            $file = $request->file('attachment');
            $path = $file->store('place-proposals', 'local');
            abort_unless(is_string($path), 503, 'The file could not be stored. Please try again.');
            $data += ['attachment_disk' => 'local', 'attachment_path' => $path, 'attachment_name' => mb_substr(basename($file->getClientOriginalName()), 0, 255)];
        }

        return $data;
    }

    /** Student: their proposals for one enrollment. Coordinator: every proposal in their programs. */
    public function index(Request $request, OpportunityEligibility $eligibility, ?int $enrollment = null)
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator], true), 403);
        $scope = StudentAccess::enrollments($request->user());
        if ($enrollment !== null) {
            $scope->whereKey((clone $scope)->findOrFail($enrollment)->id);
        }
        $proposals = InternshipPlaceProposal::whereIn('student_enrollment_id', SyntheticData::hide($request, $scope, 'student_enrollments.is_synthetic')->select('id'))
            ->when($request->filled('status'), fn ($q) => $q->where('status', $request->string('status')))
            ->with(['studentEnrollment.programTerm.program', 'studentEnrollment.programTerm.academicTerm', 'studentEnrollment.student.user', 'hostEstablishment'])
            ->orderByRaw("FIELD(status, 'submitted', 'needs_info', 'approved', 'declined', 'withdrawn')")->latest('id')->limit(200)->get();

        return response()->json(['data' => $proposals->map(fn ($p) => $this->present($p, $eligibility))->values()], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request, int $enrollment, OpportunityEligibility $eligibility)
    {
        abort_unless($request->user()->role === Role::Student, 403);
        $record = StudentAccess::enrollments($request->user())->with('programTerm')->findOrFail($enrollment);
        $proposal = PlaceProposals::submit($request->user(), $record, $this->fields($request));

        return response()->json(['data' => $this->present($proposal->fresh(), $eligibility)], 201);
    }

    public function resubmit(Request $request, int $proposal, OpportunityEligibility $eligibility)
    {
        abort_unless($request->user()->role === Role::Student, 403);
        $record = $this->proposal($request, $proposal);
        $old = $record->attachment_path;
        PlaceProposals::resubmit($request->user(), $record, $this->fields($request));
        if ($old && $record->attachment_path !== $old) {
            Storage::disk('local')->delete($old);
        }

        return response()->json(['data' => $this->present($record->fresh(), $eligibility)]);
    }

    public function withdraw(Request $request, int $proposal)
    {
        abort_unless($request->user()->role === Role::Student, 403);
        PlaceProposals::withdraw($request->user(), $this->proposal($request, $proposal));

        return response()->noContent();
    }

    public function review(Request $request, int $proposal, OpportunityEligibility $eligibility)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $data = $request->validate(['decision' => ['required', 'in:approve,decline,needs_info'],
            'note' => ['required_unless:decision,approve', 'nullable', 'string', 'min:5', 'max:1000']],
            ['note.required_unless' => 'Give the student a reason or say what information you need.']);
        $record = $this->proposal($request, $proposal);
        PlaceProposals::review($request->user(), $record, $data['decision'], $data['note'] ?? null);

        return response()->json(['data' => $this->present($record->fresh(), $eligibility)]);
    }

    public function host(Request $request, int $proposal, OpportunityEligibility $eligibility)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $data = $request->validate(['host_establishment_id' => ['nullable', 'integer'],
            'capacity' => ['required_without:host_establishment_id', 'nullable', 'integer', 'min:1', 'max:100']],
            ['capacity.required_without' => 'Enter how many interns this company can take this term.']);
        $record = $this->proposal($request, $proposal);
        PlaceProposals::attachHost($request->user(), $record, $data['host_establishment_id'] ?? null, $data['capacity'] ?? null);

        return response()->json(['data' => $this->present($record->fresh(), $eligibility)]);
    }

    public function attachment(Request $request, int $proposal)
    {
        $record = $this->proposal($request, $proposal);
        abort_unless($record->attachment_path && Storage::disk($record->attachment_disk)->exists($record->attachment_path), 404);

        return Storage::disk($record->attachment_disk)->download($record->attachment_path, $record->attachment_name,
            ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff']);
    }

    /** Coordinator: which students marked interest in which eligible opportunities (newest first). */
    public function interests(Request $request)
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);
        $rows = DB::table('opportunity_interests as i')
            ->join('student_enrollments as e', 'e.id', '=', 'i.student_enrollment_id')
            ->join('students as s', 's.id', '=', 'e.student_id')->join('users as u', 'u.id', '=', 's.user_id')
            ->join('opportunities as o', 'o.id', '=', 'i.opportunity_id')->join('host_establishments as h', 'h.id', '=', 'o.host_establishment_id')
            ->whereIn('i.student_enrollment_id', StudentAccess::enrollments($request->user())->select('id'))
            ->whereNull('i.withdrawn_at')
            ->when(! $request->boolean('include_synthetic'), fn ($q) => $q->where('e.is_synthetic', false))
            ->orderByDesc('i.expressed_at')->limit(200)
            ->get(['e.id as enrollment_id', 'u.name as student', 's.student_number', 'o.id as opportunity_id', 'o.title as opportunity', 'h.name as host', 'h.city', 'i.expressed_at']);

        return response()->json(['data' => $rows], headers: ['Cache-Control' => 'no-store']);
    }
}
