<?php

namespace App\Services;

use App\Enums\Role;
use App\Models\Moa;
use App\Models\Program;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Str;
use Throwable;

/**
 * Add agreement → upload the PDF: reads the agreement's text and finds the reference (MOA No.), the company, the
 * programs covered and the effective and expiry dates, so the coordinator only checks them before saving. Nothing is
 * saved here. A scanned image has no text; then nothing is found and the coordinator types the details.
 */
class AgreementPdfScan
{
    private const DATE = '([A-Z][a-z]{2,8}\.?\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4})';

    /** $test: the viewer's mode. An existing agreement is only reported from that mode (Real never mentions test). */
    public static function scan(User $actor, string $path, bool $test = false): array
    {
        // A scanned agreement (no text in the PDF) is read with OCR.
        $text = DocumentText::read($path, 'application/pdf');
        $text = str_replace(["\u{00A0}", "\r"], [' ', "\n"], $text);
        // A tab or a wide gap separates table cells (label | value): treat it as a line break, so a value never
        // runs into the next label or cell.
        $flat = preg_replace('/ +/u', ' ', preg_replace('/\t+| {2,}/u', "\n", $text));

        // An agreement code (UMTC-BSA-MOA-2026-001) is taken exactly, even when the PDF glues it to other words.
        $reference = self::first($flat, [
            '/(UMTC-[A-Z]{2,8}-MOA-\d{4}-\d{1,4})/',
            '/\b([A-Z]{2,8}-[A-Z]{2,8}-MOA-\d{4}-\d{1,4})/',
        ]) ?? self::first($flat, [
            '/\bMOA\s*(?:No\.?|Number|Reference(?:\s*No\.?)?)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-\/\.]{3,}[A-Z0-9])/i',
            '/\b(?:Agreement|Reference)\s*(?:No\.?|Number)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-\/\.]{3,}[A-Z0-9])/i',
            '/\b([A-Z]{2,}(?:-[A-Z0-9]+)*-MOA-[A-Z0-9\-]+)\b/',
        ]);
        $company = self::first($flat, [
            '/Host\s+Training\s+Establishment\s*[:\-]?\s*([^\n]+?)\s*(?:\(([A-Z0-9\-]+)\))?\s*$/mi',
            '/(?:Host\s+Establishment|HTE\s+Name|Company(?:\s+Name)?)\s*[:\-]?\s*([^\n]+?)\s*(?:\(([A-Z0-9\-]+)\))?\s*$/mi',
            // CHED-style details table: "Partner Institution and Its Implementing Office | Tagum City Police Station – Operations".
            // The whole line is kept: names have dashes too ("Tagum City Jail - Female Dormitory (BJMP) – Jail ...").
            '/Partner\s+Institution\s+and\s+Its\s+Implementing\s+Office\s*[:\-]?\s*([^\n]+?)\s*$/miu',
        ]);
        $effective = self::date(self::first($flat, ['/Effective\s*(?:Date|on)?\s*[:\-]?\s*'.self::DATE.'/i',
            '/Commencement\s*(?:Date)?\s*[:\-]?\s*'.self::DATE.'/i']));
        $expires = self::date(self::first($flat, ['/(?:Valid\s+Until|Valid\s+Thru|Expir(?:y|ation|es)(?:\s+Date|\s+on)?)\s*[:\-]?\s*'.self::DATE.'/i',
            '/Completion\s*(?:Date)?\s*[:\-]?\s*'.self::DATE.'/i']));
        // Only a month and year written ("Commencement Date: July 2024"): the 1st of that month, flagged for checking.
        $monthOnly = false;
        if (! $effective && ($m = self::first($flat, ['/(?:Effective|Commencement)\s*(?:Date|on)?\s*[:\-]?\s*'.self::MONTH_YEAR.'/i']))) {
            $effective = self::monthYear($m);
            $monthOnly = $effective !== null;
        }
        if (! $expires && ($m = self::first($flat, ['/(?:Valid\s+Until|Expir(?:y|ation|es)(?:\s+Date)?|Completion)\s*(?:Date)?\s*[:\-]?\s*'.self::MONTH_YEAR.'/i']))) {
            $expires = self::monthYear($m);
            $monthOnly = $monthOnly || $expires !== null;
        }

        // The company: one in the coordinator's reach, by name (or by the code in brackets, e.g. HTE-001).
        $hosts = HostAccess::query($actor)->whereNull('archived_at')->get(['id', 'code', 'name']);
        $host = null;
        if ($company) {
            $want = self::key($company);
            // Exact name; else the longest company name inside the line (Female Dormitory, not just "Tagum City Jail");
            // else a line inside exactly one company name.
            $inside = $hosts->filter(fn ($h) => strlen(self::key($h->name)) >= 8 && str_contains(' '.$want.' ', ' '.self::key($h->name).' '));
            $around = $hosts->filter(fn ($h) => strlen($want) >= 8 && str_contains(self::key($h->name), $want));
            $host = $hosts->first(fn ($h) => self::key($h->name) === $want)
                ?? $inside->sortByDesc(fn ($h) => strlen(self::key($h->name)))->first()
                ?? ($around->count() === 1 ? $around->first() : null);
            if (! $host && preg_match('/\(([A-Z0-9\-]+)\)/', (string) self::first($flat, ['/Host\s+Training\s+Establishment\s*[:\-]?\s*([^\n]+)$/mi']), $code)) {
                $host = $hosts->first(fn ($h) => Str::endsWith(strtoupper((string) $h->code), strtoupper($code[1])));
            }
        }
        // No labelled company: a company of the list whose full name is written in the agreement (longest name wins,
        // so "Tagum City Police Station" beats "Tagum City").
        if (! $host) {
            $whole = ' '.self::key($flat).' ';
            $host = $hosts->filter(fn ($h) => strlen(self::key($h->name)) >= 8 && str_contains($whole, ' '.self::key($h->name).' '))
                ->sortByDesc(fn ($h) => strlen($h->name))->first();
            $company ??= $host?->name;
        }

        // Programs covered: the codes or names written in the agreement, limited to the coordinator's programs.
        $programs = ($actor->role === Role::Admin ? Program::query() : $actor->programs())->where('is_active', true)->get(['programs.id', 'programs.code', 'programs.name']);
        $covered = self::first($flat, ['/Programs?\s+Covered\s*[:\-]?\s*([^\n]+)/i']) ?? '';
        $programIds = $programs->filter(fn ($p) => preg_match('/\b'.preg_quote($p->code, '/').'\b/i', $covered) || ($p->name && stripos($covered, $p->name) !== false)
            || stripos($covered, preg_replace('/^BS\s+/i', 'Bachelor of Science in ', (string) $p->name)) !== false)->pluck('id')->values()->all();
        // No "Programs covered" line: the program code written in brackets anywhere, e.g. "Criminology (BSCRIM)".
        if ($programIds === [] && $covered === '') {
            $programIds = $programs->filter(fn ($p) => preg_match('/\(\s*'.preg_quote($p->code, '/').'\s*\)/i', $flat))->pluck('id')->values()->all();
        }

        $today = CarbonImmutable::today();
        $status = $effective && $expires && $expires >= $today->toDateString() && $effective <= $today->toDateString() ? 'active' : 'draft';
        $duplicate = $reference ? Moa::where('reference_number', $reference)->first(['id', 'reference_number']) : null;
        // The company already has an agreement still in force: it may be the same one uploaded again.
        $existing = $host ? Moa::where('host_establishment_id', $host->id)->where('is_synthetic', $test)->whereNull('archived_at')
            ->whereIn('status', ['active', 'draft'])->whereDate('expires_on', '>=', $today)->orderByDesc('expires_on')
            ->first(['reference_number', 'status', 'expires_on']) : null;

        return [
            'text_found' => trim($text) !== '',
            'reference_number' => $reference,
            'company' => $company,
            'host_establishment_id' => $host?->id,
            'host_name' => $host?->name,
            'effective_on' => $effective,
            'expires_on' => $expires,
            'program_ids' => $programIds,
            'status' => $status,
            'duplicate_reference' => $duplicate !== null,
            'dates_month_only' => $monthOnly,
            'existing_agreement' => $existing ? ['reference_number' => $existing->reference_number, 'status' => $existing->status->value ?? (string) $existing->status,
                'expires_on' => $existing->expires_on?->toDateString()] : null,
        ];
    }

    private const MONTH_YEAR = '((?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{4})';

    private static function monthYear(string $value): ?string
    {
        try {
            $date = CarbonImmutable::parse('1 '.str_replace('.', '', $value));

            return $date->year > 1990 && $date->year < 2100 ? $date->startOfMonth()->toDateString() : null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function first(string $text, array $patterns): ?string
    {
        foreach ($patterns as $pattern) {
            if (preg_match($pattern, $text, $m) && trim($m[1]) !== '') {
                return trim($m[1], " \t.,;:");
            }
        }

        return null;
    }

    private static function date(?string $value): ?string
    {
        if (! $value) {
            return null;
        }
        try {
            $date = preg_match('/^\d{1,2}\/\d{1,2}\/\d{4}$/', $value)
                ? CarbonImmutable::createFromFormat('!m/d/Y', $value) : CarbonImmutable::parse(str_replace('.', '', $value));

            return $date && $date->year > 1990 && $date->year < 2100 ? $date->toDateString() : null;
        } catch (Throwable) {
            return null;
        }
    }

    private static function key(string $value): string
    {
        return trim(preg_replace('/[^a-z0-9]+/', ' ', strtolower(preg_replace('/\([^)]*\)/', '', $value))));
    }
}
