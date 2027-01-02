<?php

namespace App\Support;

/**
 * The skill statements in an opportunity's free-text qualifications, for semantic matching (FR-05, SO2).
 *
 * Companies also write who may apply (year level, sex) and which papers to bring there. Those say nothing about
 * what the student can do: comparing them with a student's skills only adds noise, and sex must never change a
 * similarity score. The system applies such conditions as rules instead (OpportunityEligibility). Anything not
 * recognized as one of them is kept, so an unusual skill is never lost.
 */
class QualificationSkills
{
    /** Never compared, whatever else the statement says. */
    private const PERSONAL = '/\b(fe)?males?\b|\b(wo)?m[ae]n\b|\byears? old\b|\bcivil status\b|\bheight\b/i';

    /** The statement is about ability, so it stays even when it also names a course or a document. */
    private const ABILITY = '/\b(knowledge|skill\w*|abilit\w+|able to|experience\w*|proficien\w+|familiar\w*|understanding|competen\w+|trained in|marunong)\b/i';

    private const ELIGIBILITY = [
        '/\beligible for (the )?(internship|ojt|practicum)\b/i',
        '/\brequirements?\b.*\b(cleared|completed?|approved|submitted)\b/i',
        '/^((incoming|graduating|currently|enrolled|an?|must be|[1-5](st|nd|rd|th)[- ]year)\s+)*(BS|AB|BA|Bachelor)\w*\b.*\bstudents?$/i',
        '/^((must be|at least|an?|incoming|graduating)\s+)*([1-5](st|nd|rd|th)|first|second|third|fourth|fifth)[- ]year( level)?( students?)?( and up)?$/i',
    ];

    private const DOCUMENTS = '/\b(resume|résumé|curriculum vitae|cv|endorsement|recommendation letter|application letter|letter of intent|certificate of (registration|enrollment|good moral)|good moral|medical (certificate|exam\w*)|neuro\w*|psychological exam\w*|clearance|drug test\w*|school documents?|transcript|birth certificate|waiver|parental? consent|insurance|memorandum of agreement|moa|uniform|2x2|id pictures?|valid ids?|vaccination)\b/i';

    public static function from(?string $qualifications): string
    {
        $statements = preg_split('/[;\r\n•]+|\.(?=\s|$)/u', (string) $qualifications) ?: [];

        return collect($statements)
            ->map(fn (string $part) => trim(preg_replace('/^\s*[-*]?\s*(other\s+)?(requirements?|qualifications?)\s*:/i', '', $part), " \t-*,"))
            ->filter(fn (string $part) => $part !== '' && self::describesSkill($part))
            ->unique(fn (string $part) => mb_strtolower($part))
            ->implode('; ');
    }

    private static function describesSkill(string $statement): bool
    {
        if (preg_match(self::PERSONAL, $statement)) {
            return false;
        }
        if (preg_match(self::ABILITY, $statement)) {
            return true;
        }
        foreach (self::ELIGIBILITY as $pattern) {
            if (preg_match($pattern, $statement)) {
                return false;
            }
        }

        return ! preg_match(self::DOCUMENTS, $statement);
    }
}
