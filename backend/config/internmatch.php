<?php

return [
    'timezone' => env('INTERNSHIP_TIMEZONE', 'Asia/Manila'),
    // Non-working days (Y-m-d) excluded from working-day counts (spec §13); no time can be logged on them.
    // Confirmed holidays are listed here; more can be added with INTERNSHIP_HOLIDAYS (comma-separated).
    'holidays' => array_values(array_unique(array_merge(
        [
            // SY 2025-2026, 1st Semester (Proclamation No. 727, s. 2024).
            '2025-08-21', // Ninoy Aquino Day
            '2025-08-25', // National Heroes Day
            '2025-10-31', // Additional special (non-working) day
            '2025-12-08', // Feast of the Immaculate Conception
            // SY 2025-2026, 2nd Semester (Proclamation No. 1006, s. 2025; Eid'l Fitr: Proclamation No. 1189, s. 2026).
            // EDSA Anniversary (Feb 25, 2026) was a special working day, so it is not listed.
            '2026-01-01', // New Year's Day
            '2026-02-17', // Chinese New Year
            '2026-03-20', // Eid'l Fitr
            '2026-04-02', // Maundy Thursday
            '2026-04-03', // Good Friday
            '2026-04-04', // Black Saturday
            '2026-04-09', // Araw ng Kagitingan
            '2026-05-01', // Labor Day
            // SY 2026-2027 (Proclamation No. 1006, s. 2025, for 2026; No. 1427, s. 2026, for 2027).
            // The NCR-only ASEAN Summit days (Nov 16-18, 2026) do not apply in Tagum City.
            // Eid'l Fitr 2027 and Eid'l Adha are not listed (left out on the coordinator's instruction).
            '2026-08-21', // Ninoy Aquino Day
            '2026-08-31', // National Heroes Day
            '2026-11-01', // All Saints' Day
            '2026-11-02', // All Souls' Day
            '2026-11-30', // Bonifacio Day
            '2026-12-08', // Feast of the Immaculate Conception
            '2026-12-24', // Christmas Eve
            '2026-12-25', // Christmas Day
            '2026-12-30', // Rizal Day
            '2026-12-31', // Last Day of the Year
            '2027-01-01', // New Year's Day
            '2027-02-06', // Chinese New Year
            '2027-03-25', // Maundy Thursday
            '2027-03-26', // Good Friday
            '2027-03-27', // Black Saturday
            '2027-04-09', // Araw ng Kagitingan
            '2027-05-01', // Labor Day
            '2027-06-12', // Independence Day
        ],
        array_filter(array_map('trim', explode(',', (string) env('INTERNSHIP_HOLIDAYS', '')))),
    ))),
    // Student profiles → History → Move to next term: a move into an ENDED term is allowed only for these
    // pairs (term code => term code). Every other move goes to the current or an upcoming term.
    'move_into_ended_terms' => [
        'SYN-BSA-2025-1' => 'SYN-BSA-2025-2', // AY 2025-2026 1st Semester => AY 2025-2026 2nd Semester
    ],
    // Spec §17A-B decision #9: emailed one-time activation links, valid 72 hours by default.
    'activation_hours' => (int) env('ACCOUNT_ACTIVATION_HOURS', 72),

    // Student numbers whose ACCOUNT survives internmatch:purge-synthetic (their synthetic records are still removed).
    'synthetic_keep_student_numbers' => array_values(array_filter(array_map('trim', explode(',', (string) env('SYNTHETIC_KEEP_STUDENT_NUMBERS', '150001'))))),
    // Base URL of the portal used in activation e-mails.
    'portal_url' => rtrim(env('PORTAL_URL', 'http://localhost:8080'), '/'),
];
