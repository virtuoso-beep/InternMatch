<?php

namespace App\Services;

use App\Models\HostEstablishment;
use App\Models\Student;
use Illuminate\Support\Facades\DB;

/**
 * Choices for a student's preferred internship location: the cities and municipalities of the active host
 * establishments linked to the student's programs (by capacity, import, opportunity or agreement, the same
 * links HostAccess uses). Students pick up to three; with a travel distance they filter the Opportunities list
 * and coordinators see them. Recommendations do not use them.
 */
class PreferredLocations
{
    /** @return list<string> */
    public static function for(?Student $student): array
    {
        if (! $student) {
            return [];
        }
        $programs = DB::table('student_enrollments as e')->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->where('e.student_id', $student->id)->distinct()->pluck('pt.program_id');
        $cities = HostEstablishment::query()->where('is_active', true)->whereNotNull('city')->where('city', '!=', '')
            ->where(fn ($hosts) => $hosts
                ->whereIn('id', DB::table('host_program_capacity')->whereIn('program_id', $programs)->select('host_establishment_id'))
                ->orWhereIn('id', DB::table('import_host_program')->whereIn('program_id', $programs)->select('host_establishment_id'))
                ->orWhereHas('opportunities.programs', fn ($query) => $query->whereIn('programs.id', $programs))
                ->orWhereHas('moas.programs', fn ($query) => $query->whereIn('programs.id', $programs)))
            ->pluck('city')
            ->map(fn (string $city) => trim(preg_replace('/\s+/', ' ', $city)))
            // One entry per place however it was typed; prefer the properly capitalised spelling ("Tagum City").
            ->groupBy(fn (string $city) => mb_strtolower($city))
            ->map(fn ($spellings) => $spellings->first(fn (string $city) => $city === mb_convert_case($city, MB_CASE_TITLE)) ?? $spellings->first())
            ->sort(SORT_NATURAL | SORT_FLAG_CASE)
            ->values()->all();

        return $cities;
    }
}
