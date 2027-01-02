<?php

namespace App\Services;

use App\Models\Program;
use App\Support\PersonName;
use Dompdf\Dompdf;
use Dompdf\Options;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The final placement list, made from the saved placements of a program and batch: who goes where, what is not ready
 * yet, and what changed since the list the Dean approved. `$test` picks test or real records, never both.
 */
class FinalPlacementList
{
    /** Placements that belong on the list: the coordinator approved them. */
    private const LISTED = ['approved', 'active', 'completed', 'incomplete'];

    private const OPEN = ['pending', 'approved', 'active'];

    private static function placements(int $programId, int $termId, bool $test)
    {
        return DB::table('placements as p')
            ->join('student_enrollments as e', 'e.id', '=', 'p.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->where('pt.program_id', $programId)->where('pt.academic_term_id', $termId)
            ->where('p.is_synthetic', $test)->where('e.is_synthetic', $test);
    }

    /**
     * One entry per student, by name. A student in a station rotation has several places.
     *
     * @return list<array{enrollment_id: int, student: string, student_number: string, places: list<array<string, mixed>>}>
     */
    public static function students(int $programId, int $termId, bool $test): array
    {
        return self::placements($programId, $termId, $test)->whereIn('p.status', self::LISTED)
            ->join('students as s', 's.id', '=', 'e.student_id')->join('users as u', 'u.id', '=', 's.user_id')
            ->join('host_establishments as h', 'h.id', '=', 'p.host_establishment_id')
            ->leftJoin('users as sup', 'sup.id', '=', 'p.supervisor_id')
            ->orderBy('u.name')->orderBy('e.id')->orderBy('p.starts_on')->orderBy('p.id')
            ->get(['e.id as enrollment_id', 'u.name as student', 's.student_number', 'h.id as host_id', 'h.name as company',
                'p.starts_on', 'p.ends_on', 'sup.name as supervisor'])
            ->groupBy('enrollment_id')->map(fn (Collection $rows) => [
                'enrollment_id' => (int) $rows[0]->enrollment_id, 'student' => (string) PersonName::format($rows[0]->student),
                'student_number' => (string) $rows[0]->student_number,
                'places' => $rows->map(fn ($r) => ['host_id' => (int) $r->host_id, 'company' => $r->company,
                    'starts_on' => $r->starts_on, 'ends_on' => $r->ends_on, 'supervisor' => $r->supervisor])->values()->all(),
            ])->values()->all();
    }

    /** Changes when any student, company or date on the list changes. */
    public static function fingerprint(array $students): string
    {
        return hash('sha256', (string) json_encode($students));
    }

    /**
     * The program and batch pairs whose internships are over: every placement has ended.
     *
     * @param  list<array{0: int, 1: int, 2: bool}>  $batches  program id, term id, test data
     * @return array<string, true> keyed "program-term-test"
     */
    public static function finished(array $batches): array
    {
        if ($batches === []) {
            return [];
        }

        return DB::table('placements as p')->join('student_enrollments as e', 'e.id', '=', 'p.student_enrollment_id')
            ->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->whereIn('pt.program_id', array_unique(array_column($batches, 0)))->whereIn('pt.academic_term_id', array_unique(array_column($batches, 1)))
            ->whereIn('p.status', [...self::OPEN, 'completed', 'incomplete'])->whereColumn('p.is_synthetic', 'e.is_synthetic')
            ->groupBy('pt.program_id', 'pt.academic_term_id', 'p.is_synthetic')
            ->havingRaw("SUM(p.status IN ('pending', 'approved', 'active')) = 0")
            ->get(['pt.program_id', 'pt.academic_term_id', 'p.is_synthetic'])
            ->mapWithKeys(fn ($r) => [self::key((int) $r->program_id, (int) $r->academic_term_id, (bool) $r->is_synthetic) => true])->all();
    }

    public static function key(int $programId, int $termId, bool $test): string
    {
        return $programId.'-'.$termId.'-'.(int) $test;
    }

    /**
     * What to look at before sending: students with no company, companies without a valid agreement for the dates,
     * and companies with more students than slots.
     *
     * @return array{no_company: list<array<string, mixed>>, agreement: list<array<string, mixed>>, slots: list<array<string, mixed>>}
     */
    public static function notReady(int $programId, int $termId, bool $test, array $students): array
    {
        $listed = array_column($students, 'enrollment_id');
        $waiting = self::placements($programId, $termId, $test)->where('p.status', 'pending')->pluck('e.id')->flip();
        $noCompany = DB::table('student_enrollments as e')->join('program_terms as pt', 'pt.id', '=', 'e.program_term_id')
            ->join('students as s', 's.id', '=', 'e.student_id')->join('users as u', 'u.id', '=', 's.user_id')
            ->where('pt.program_id', $programId)->where('pt.academic_term_id', $termId)->where('e.is_synthetic', $test)
            ->where('e.status', 'enrolled')->whereNotIn('e.id', $listed)->orderBy('u.name')->get(['e.id', 'u.name'])
            ->map(fn ($r) => ['name' => (string) PersonName::format($r->name), 'waiting' => $waiting->has($r->id)])->all();

        $places = collect($students)->flatMap(fn ($s) => array_map(fn ($p) => $p + ['enrollment_id' => $s['enrollment_id']], $s['places']))->groupBy('host_id');
        $inCampus = DB::table('host_establishments')->whereIn('id', $places->keys())->where('in_campus', true)->pluck('id')->flip();
        $agreements = DB::table('moas as m')->join('moa_program as mp', 'mp.moa_id', '=', 'm.id')->where('mp.program_id', $programId)
            ->whereIn('m.host_establishment_id', $places->keys())->where('m.status', 'active')->whereNull('m.archived_at')
            ->when(! $test, fn ($q) => $q->where('m.is_synthetic', false))
            ->get(['m.host_establishment_id', 'm.effective_on', 'm.expires_on'])->groupBy('host_establishment_id');
        $slots = DB::table('host_program_capacity')->where('program_id', $programId)->where('academic_term_id', $termId)
            ->whereIn('host_establishment_id', $places->keys())->pluck('capacity', 'host_establishment_id');
        $rotation = Rotation::appliesTo(Program::find($programId));

        $agreement = $over = [];
        foreach ($places as $hostId => $rows) {
            $company = $rows[0]['company'];
            // The school's own offices need no agreement.
            if (! $inCampus->has($hostId)) {
                $valid = $agreements->get($hostId, collect());
                $covered = fn ($p) => $valid->contains(fn ($m) => $m->effective_on !== null
                    && $m->effective_on <= ($p['starts_on'] ?? today()->toDateString())
                    && ($m->expires_on === null || $m->expires_on >= ($p['ends_on'] ?? $p['starts_on'] ?? today()->toDateString())));
                $uncovered = $rows->reject($covered)->unique('enrollment_id')->count();
                if ($uncovered > 0) {
                    $agreement[] = ['company' => $company, 'students' => $uncovered, 'none' => $valid->isEmpty()];
                }
            }
            // No slot number on record: nothing to compare with.
            if ($slots->has($hostId) && ($most = self::most($rows, $rotation)) > (int) $slots[$hostId]) {
                $over[] = ['company' => $company, 'students' => $most, 'slots' => (int) $slots[$hostId]];
            }
        }

        return ['no_company' => $noCompany, 'agreement' => $agreement, 'slots' => $over];
    }

    /** Students at one company; in a station rotation, the most there at the same time (a finished week frees the seat). */
    private static function most(Collection $rows, bool $rotation): int
    {
        if (! $rotation) {
            return $rows->unique('enrollment_id')->count();
        }

        return (int) $rows->map(fn ($at) => $rows->filter(fn ($r) => ($r['starts_on'] ?? '') <= ($at['starts_on'] ?? '')
            && ($r['ends_on'] === null || $r['ends_on'] >= ($at['starts_on'] ?? '')))->unique('enrollment_id')->count())->max();
    }

    /**
     * Students added, moved or removed since the approved list. New dates or a new supervisor at the same company are
     * not a change the Dean has to approve.
     *
     * @return list<array{type: string, student: string, student_number: string, from: list<string>, to: list<string>}>
     */
    public static function changes(array $approved, array $now): array
    {
        $before = collect($approved)->keyBy('enrollment_id');
        $after = collect($now)->keyBy('enrollment_id');
        $companies = fn (?array $s) => collect($s['places'] ?? [])->pluck('company', 'host_id');
        $changes = [];
        foreach ($after->union($before)->sortBy('student') as $id => $student) {
            $old = $companies($before->get($id));
            $new = $companies($after->get($id));
            $from = $old->diffKeys($new)->values()->all();
            $to = $new->diffKeys($old)->values()->all();
            if ($from === [] && $to === []) {
                continue;
            }
            $changes[] = ['type' => ! $before->has($id) ? 'added' : (! $after->has($id) ? 'removed' : 'moved'),
                'student' => $student['student'], 'student_number' => $student['student_number'], 'from' => $from, 'to' => $to];
        }

        return $changes;
    }

    /** The student is on the list, at this company. */
    public static function covers(array $students, int $enrollmentId, int $hostId): bool
    {
        foreach ($students as $student) {
            if ((int) $student['enrollment_id'] === $enrollmentId) {
                return in_array($hostId, array_map('intval', array_column($student['places'], 'host_id')), true);
            }
        }

        return false;
    }

    /** "2 added, 1 moved" */
    public static function summary(array $changes): string
    {
        $counts = array_count_values(array_column($changes, 'type'));

        return collect(['added', 'moved', 'removed'])->filter(fn ($t) => isset($counts[$t]))->map(fn ($t) => $counts[$t].' '.$t)->implode(', ');
    }

    /** The list as a PDF. */
    public static function pdf(array $data): string
    {
        $html = view('approvals.placement-list', $data + [
            'rotation' => collect($data['students'])->contains(fn ($s) => count($s['places']) > 1),
            'seal' => 'data:image/png;base64,'.base64_encode((string) file_get_contents(public_path('admin-ui/images/brand/umtc-seal-128.png'))),
        ])->render();
        $options = new Options;
        $options->setIsRemoteEnabled(false);
        $options->setIsPhpEnabled(false);
        $options->setIsJavascriptEnabled(false);
        $options->setDefaultFont('DejaVu Sans');
        $dompdf = new Dompdf($options);
        $dompdf->loadHtml($html, 'UTF-8');
        $dompdf->setPaper('A4', 'landscape');
        $dompdf->render();

        return (string) $dompdf->output();
    }
}
