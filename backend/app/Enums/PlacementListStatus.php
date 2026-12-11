<?php

namespace App\Enums;

enum PlacementListStatus: string
{
    case Pending = 'pending';
    case Approved = 'approved';
    case Returned = 'returned';

    /** Plain words shown to people. */
    public function label(): string
    {
        return match ($this) {
            self::Pending => 'Pending Dean Approval',
            self::Approved => 'Approved',
            self::Returned => 'Returned for Revision',
        };
    }
}
