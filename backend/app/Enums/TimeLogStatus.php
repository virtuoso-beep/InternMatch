<?php

namespace App\Enums;

enum TimeLogStatus: string
{
    /** Waiting for the supervisor. */
    case Pending = 'pending';
    /** Approved by the supervisor (or by the coordinator after a dispute): counts toward the hours. */
    case Verified = 'verified';
    /** Rejected by the supervisor: the student corrects it, or disputes it. */
    case Flagged = 'flagged';
    /** Sent back to the student by the coordinator for correction. */
    case Returned = 'returned';
    /** The student disagrees with a rejection: the coordinator decides. */
    case Disputed = 'disputed';
}
