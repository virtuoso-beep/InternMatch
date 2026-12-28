<?php

namespace App\Services;

use App\Enums\Role;
use App\Models\Endorsement;
use App\Models\Moa;
use App\Models\PlacementListSubmission;
use App\Models\User;
use App\Notifications\PortalNotification;
use App\Support\SyntheticData;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What the Dean approves, linked to the real record:
 * - a Memorandum of Agreement: it becomes Active only when the Dean approves it;
 * - an endorsement letter: it counts for its students only when the Dean approves it;
 * - a semester's placement list: deployment starts only for placements in an approved list.
 * A program with no Dean assigned waits for nobody. Records from before this rule keep working.
 */
class DeanApprovals
{
    public const TYPES = [
        'moa' => 'Memorandum of Agreement',
        'endorsement' => 'Endorsement letter',
        'placement_list' => 'Placement list',
        'document' => 'Document',
    ];

    /** @return Collection<int, User> the active deans of a program */
    public static function deans(int $programId): Collection
    {
        return User::whereIn('id', DB::table('coordinator_program')->where('program_id', $programId)->whereNull('removed_at')->select('user_id'))
            ->where('role', Role::Dean->value)->where('status', 'active')->get();
    }

    public static function hasDean(int $programId): bool
    {
        return self::deans($programId)->isNotEmpty();
    }

    /** Creates the request (unless one is already waiting for the same record) and tells the deans. */
    public static function send(User $actor, string $type, int $programId, string $title, string $details, array $link = [], ?int $documentId = null): ?int
    {
        $deans = self::deans($programId);
        if ($deans->isEmpty()) {
            return null;
        }
        $waiting = DB::table('dean_approvals')->where('type', $type)->where('status', 'pending')
            ->when(isset($link['moa_id']), fn ($q) => $q->where('moa_id', $link['moa_id']))
            ->when(isset($link['endorsement_id']), fn ($q) => $q->where('endorsement_id', $link['endorsement_id']))
            ->value('id');
        if ($waiting && $type !== 'placement_list') {
            return (int) $waiting;
        }
        $id = DB::table('dean_approvals')->insertGetId([
            'program_id' => $programId, 'requested_by' => $actor->id, 'type' => $type, 'title' => $title, 'details' => $details,
            'moa_id' => $link['moa_id'] ?? null, 'endorsement_id' => $link['endorsement_id'] ?? null, 'academic_term_id' => $link['academic_term_id'] ?? null,
            'placement_ids' => isset($link['placement_ids']) ? json_encode(array_values($link['placement_ids'])) : null,
            'document_id' => $documentId, 'status' => 'pending', 'is_synthetic' => SyntheticData::savingAsTest() || ($link['is_synthetic'] ?? false),
            'created_at' => now(), 'updated_at' => now(),
        ]);
        Audit::record($actor, 'dean_approval.requested', $actor, ['dean_approval_id' => $id, 'type' => $type, 'title' => $title], $programId);
        foreach ($deans as $dean) {
            $dean->notify(new PortalNotification('Approval needed: '.self::TYPES[$type], $actor->name.' asks you to approve: '.$title.'.', ['url' => '/dean/approvals']));
        }

        return $id;
    }

    public static function moaApproved(int $moaId): bool
    {
        return DB::table('dean_approvals')->where('moa_id', $moaId)->where('status', 'approved')->exists();
    }

    /**
     * True when the placement may start: its program has no dean, the dean approved the final placement list of its
     * program and batch, or (requests made before final lists existed) it is in a placement list the dean approved.
     */
    public static function placementCleared(int $placementId, int $programId): bool
    {
        if (! self::hasDean($programId)) {
            return true;
        }
        $termId = DB::table('placements')->where('placements.id', $placementId)
            ->join('student_enrollments as e', 'e.id', '=', 'placements.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')->value('pt.academic_term_id');

        return ($termId && PlacementListSubmission::approvedFor($programId, (int) $termId))
            || DB::table('dean_approvals')->where('type', 'placement_list')->where('status', 'approved')
                ->whereRaw('JSON_CONTAINS(placement_ids, ?)', [json_encode($placementId)])->exists();
    }

    /** An agreement recorded as active waits for the dean: saved as "pending signature" and sent. */
    public static function sendAgreement(User $actor, Moa $moa): ?int
    {
        $moa->loadMissing(['hostEstablishment', 'programs']);
        $program = $moa->programs->first(fn ($p) => self::hasDean($p->id));
        if (! $program) {
            return null;
        }

        return self::send($actor, 'moa', $program->id, 'Agreement '.$moa->reference_number.' with '.$moa->hostEstablishment?->name,
            'Effective '.$moa->effective_on?->toFormattedDateString().' until '.$moa->expires_on?->toFormattedDateString().'. Programs: '.$moa->programs->pluck('code')->implode(', ').'.',
            ['moa_id' => $moa->id, 'is_synthetic' => (bool) $moa->is_synthetic], $moa->document_id);
    }

    /** A new (or corrected) endorsement letter waits for the dean before it counts. */
    public static function sendLetter(User $actor, Endorsement $letter): void
    {
        if (! self::hasDean($letter->program_id)) {
            return;
        }
        $letter->loadMissing(['hostEstablishment', 'students.student.user']);
        DB::table('endorsements')->where('id', $letter->id)->update(['dean_status' => 'pending']);
        $names = $letter->students->map(fn ($s) => $s->student?->user?->name)->filter()->values();
        self::send($actor, 'endorsement', $letter->program_id, 'Endorsement letter to '.$letter->hostEstablishment?->name,
            $names->count().' '.($names->count() === 1 ? 'student' : 'students').': '.$names->implode(', ').'.',
            ['endorsement_id' => $letter->id, 'is_synthetic' => (bool) $letter->hostEstablishment?->is_synthetic], $letter->document_id);
    }

    /** What the dean's answer changes on the record. */
    public static function apply(object $row, string $decision): ?string
    {
        if ($row->type === 'endorsement' && $row->endorsement_id) {
            DB::table('endorsements')->where('id', $row->endorsement_id)->update(['dean_status' => $decision === 'approved' ? 'approved' : 'returned']);
        }
        if ($row->type === 'moa' && $row->moa_id && $decision === 'approved') {
            $moa = Moa::find($row->moa_id);
            if ($moa && in_array($moa->status->value, ['draft', 'pending_signature'], true) && $moa->document_id && $moa->effective_on && $moa->expires_on) {
                // Only agreements of the same data mode: a test agreement never blocks a real one.
                $clash = Moa::where('host_establishment_id', $moa->host_establishment_id)->where('status', 'active')->whereKeyNot($moa->id)
                    ->where('is_synthetic', (bool) $moa->is_synthetic)
                    ->whereDate('effective_on', '<=', $moa->expires_on)->whereDate('expires_on', '>=', $moa->effective_on)->exists();
                if ($clash) {
                    return 'The agreement stays pending: the company already has an active agreement for these dates.';
                }
                $moa->forceFill(['status' => 'active'])->save();

                return 'The agreement is now Active.';
            }
        }

        return null;
    }
}
