<?php

namespace App\Services;

use App\Enums\EnrollmentStatus;
use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\InternshipPlaceProposal;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PortalNotification;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Students propose a company for their internship; the program's coordinator approves, declines or asks for
 * more information. Approval does not place anyone: the usual rules still apply (spec §5-§6). The progress of an
 * approved proposal is read from the real records: host establishment, valid agreement covering the program,
 * an eligible opportunity (slot), then the student's placement there.
 */
class PlaceProposals
{
    public const MAX_OPEN = 3;

    /** Where an approved proposal stands, from live records. */
    public static function progress(InternshipPlaceProposal $proposal, OpportunityEligibility $eligibility): array
    {
        if ($proposal->status !== 'approved') {
            return ['stage' => $proposal->status, 'placement_status' => null];
        }
        $host = $proposal->hostEstablishment;
        $enrollment = $proposal->studentEnrollment;
        if (! $host) {
            return ['stage' => 'add_host', 'placement_status' => null];
        }
        $placement = Placement::where('student_enrollment_id', $enrollment->id)->where('host_establishment_id', $host->id)
            ->whereIn('status', ['pending', 'approved', 'active', 'completed'])->latest('id')->first();
        if ($placement) {
            return ['stage' => 'placed', 'placement_status' => $placement->status->value];
        }
        $agreement = $host->moas()->get()->contains(fn ($moa) => in_array($moa->statusOn(), ['active', 'expiring'], true)
            && $moa->coversProgram($enrollment->programTerm->program_id));
        if (! $agreement) {
            return ['stage' => 'register_agreement', 'placement_status' => null];
        }
        $slot = Opportunity::where('host_establishment_id', $host->id)->get()
            ->contains(fn (Opportunity $opportunity) => $eligibility->inspect($enrollment, $opportunity) !== null);

        return ['stage' => $slot ? 'approve_placement' : 'create_opportunity', 'placement_status' => null];
    }

    public static function submit(User $student, StudentEnrollment $enrollment, array $data): InternshipPlaceProposal
    {
        abort_unless($enrollment->status === EnrollmentStatus::Enrolled, 422, 'This enrollment is closed.');
        abort_if(Placement::where('student_enrollment_id', $enrollment->id)->whereIn('status', ['pending', 'approved', 'active'])->exists(), 422,
            'You already have a placement for this term. Ask your coordinator if you want to change it.');
        $open = InternshipPlaceProposal::where('student_enrollment_id', $enrollment->id)->whereIn('status', InternshipPlaceProposal::OPEN)->count();
        abort_if($open >= self::MAX_OPEN, 422, 'You can have up to '.self::MAX_OPEN.' proposals waiting for review. Withdraw one first.');

        $proposal = DB::transaction(function () use ($student, $enrollment, $data) {
            $proposal = InternshipPlaceProposal::create($data + ['student_enrollment_id' => $enrollment->id, 'status' => 'submitted']);
            Audit::record($student, 'place_proposal.submitted', $proposal, ['company' => $proposal->company_name], $enrollment->programTerm->program_id);

            return $proposal;
        });
        self::notifyCoordinators($enrollment, 'New internship place proposed',
            ($student->name ?: 'A student').' proposed '.$proposal->company_name.' ('.$proposal->city.') for their internship.');

        return $proposal;
    }

    public static function resubmit(User $student, InternshipPlaceProposal $proposal, array $data): InternshipPlaceProposal
    {
        abort_unless($proposal->status === 'needs_info', 409, 'Only a proposal waiting for more information can be updated.');
        DB::transaction(function () use ($student, $proposal, $data) {
            $proposal->update($data + ['status' => 'submitted']);
            Audit::record($student, 'place_proposal.resubmitted', $proposal, ['company' => $proposal->company_name], $proposal->studentEnrollment->programTerm->program_id);
        });
        self::notifyCoordinators($proposal->studentEnrollment, 'Proposal updated',
            ($student->name ?: 'A student').' added the information you asked for on '.$proposal->company_name.'.');

        return $proposal;
    }

    public static function withdraw(User $student, InternshipPlaceProposal $proposal): void
    {
        abort_unless(in_array($proposal->status, InternshipPlaceProposal::OPEN, true), 409, 'Only a proposal still under review can be withdrawn.');
        DB::transaction(function () use ($student, $proposal) {
            $proposal->update(['status' => 'withdrawn']);
            Audit::record($student, 'place_proposal.withdrawn', $proposal, [], $proposal->studentEnrollment->programTerm->program_id);
        });
    }

    public static function review(User $coordinator, InternshipPlaceProposal $proposal, string $decision, ?string $note): void
    {
        abort_unless($coordinator->role === Role::Coordinator, 403);
        abort_unless(in_array($proposal->status, InternshipPlaceProposal::OPEN, true), 409, 'This proposal has already been decided.');
        $status = ['approve' => 'approved', 'decline' => 'declined', 'needs_info' => 'needs_info'][$decision];
        DB::transaction(function () use ($coordinator, $proposal, $status, $note) {
            $proposal->update(['status' => $status, 'coordinator_note' => $note, 'reviewed_by' => $coordinator->id, 'reviewed_at' => now()]);
            Audit::record($coordinator, 'place_proposal.'.$status, $proposal, ['note' => $note], $proposal->studentEnrollment->programTerm->program_id);
        });
        $message = match ($status) {
            'approved' => 'Your coordinator approved '.$proposal->company_name.'. They will now arrange the agreement and slot before your placement.',
            'declined' => 'Your proposal for '.$proposal->company_name.' was declined: '.$note,
            default => 'Your coordinator needs more information about '.$proposal->company_name.': '.$note,
        };
        $proposal->studentEnrollment->student->user?->notify(new PortalNotification('Internship place proposal', $message));
    }

    /** Link an approved proposal to an existing host the coordinator can access, or create the host from it. */
    public static function attachHost(User $coordinator, InternshipPlaceProposal $proposal, ?int $hostId, ?int $capacity): HostEstablishment
    {
        abort_unless($coordinator->role === Role::Coordinator, 403);
        abort_unless($proposal->status === 'approved', 409, 'Approve the proposal first.');
        abort_if($proposal->host_establishment_id !== null, 409, 'This proposal is already linked to a host establishment.');
        $programTerm = $proposal->studentEnrollment->programTerm;
        if ($hostId !== null) {
            $host = HostAccess::query($coordinator)->findOrFail($hostId);
        } else {
            $same = HostAccess::query($coordinator)->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower(trim($proposal->company_name))])->first();
            if ($same) {
                throw ValidationException::withMessages(['host' => "A host establishment named \"{$same->name}\" already exists. Link it instead."]);
            }
            $host = HostManagement::create($coordinator, [
                'code' => 'SP-'.str_pad((string) $proposal->id, 6, '0', STR_PAD_LEFT), 'name' => $proposal->company_name,
                'address' => $proposal->address, 'city' => $proposal->city, 'contact_name' => $proposal->contact_name,
                'contact_email' => $proposal->contact_email, 'contact_number' => $proposal->contact_phone,
                'capacities' => [['program_id' => $programTerm->program_id, 'academic_term_id' => $programTerm->academic_term_id, 'capacity' => $capacity]],
            ]);
        }
        DB::transaction(function () use ($coordinator, $proposal, $host, $programTerm) {
            $proposal->update(['host_establishment_id' => $host->id]);
            Audit::record($coordinator, 'place_proposal.host_linked', $proposal, ['host_establishment_id' => $host->id], $programTerm->program_id);
        });

        return $host;
    }

    private static function notifyCoordinators(StudentEnrollment $enrollment, string $title, string $body): void
    {
        User::where('role', Role::Coordinator)->where('status', 'active')
            ->whereHas('programs', fn ($q) => $q->whereKey($enrollment->programTerm->program_id))->get()
            ->each(fn (User $coordinator) => $coordinator->notify(new PortalNotification($title, $body)));
    }
}
