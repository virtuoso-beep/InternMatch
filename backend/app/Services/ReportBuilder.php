<?php

namespace App\Services;

use App\Enums\PlacementStatus;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\EventAttendance;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\Recommendation;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use Illuminate\Support\Facades\DB;

class ReportBuilder
{
    public const KINDS = ['placement', 'progress', 'hours', 'requirements', 'evaluation', 'recommendation', 'summary', 'terminal'];

    /**
     * Synthetic test records (student_enrollments.is_synthetic) are left out unless $includeSynthetic is true.
     * When they are included and present, the payload is marked contains_synthetic and every row gains a
     * trailing test_record column (yes/no), so exports can never pass test data off as real.
     */
    public function build(ProgramTerm $term, string $kind, bool $includeSynthetic = false): array
    {
        $enrollments = StudentEnrollment::where('program_term_id', $term->id)->when(! $includeSynthetic, fn ($q) => $q->where('is_synthetic', false))
            ->with('student.user')->orderBy('id')->get();
        $placements = Placement::whereIn('student_enrollment_id', $enrollments->pluck('id'))->with(['hostEstablishment', 'opportunity', 'supervisor'])->orderBy('id')->get();
        $names = $enrollments->mapWithKeys(fn ($e) => [$e->id => $e->student->user?->name ?? 'Archived student account']);
        // Certified hours toward the required ones, with in-campus training and earlier semesters of the same practicum.
        $certified = in_array($kind, ['progress', 'terminal'], true) ? PlacementReadiness::certifiedMinutes($enrollments->modelKeys()) : [];
        $rows = [];
        $owners = []; // enrollment id behind each row (null = aggregate row)
        switch ($kind) {
            case 'placement':
                $columns = ['placement_id', 'enrollment_id', 'student', 'host', 'opportunity', 'status', 'supervisor', 'starts_on', 'ends_on'];
                foreach ($placements as $p) {
                    $rows[] = [$p->id, $p->student_enrollment_id, $names[$p->student_enrollment_id], $p->hostEstablishment->name, $p->opportunity->title, $p->status->value, $p->supervisor?->name, $p->starts_on?->toDateString(), $p->ends_on?->toDateString()];
                    $owners[] = $p->student_enrollment_id;
                }
                break;
            case 'progress':
                $columns = ['enrollment_id', 'student', 'enrollment_status', 'placement_status', 'required_hours', 'certified_hours', 'remaining_hours', 'attention_conditions'];
                foreach ($enrollments as $e) {
                    $p = $placements->where('student_enrollment_id', $e->id)->last();
                    $minutes = $certified[$e->id] ?? 0;
                    $hours = $term->program->required_ojt_hours;
                    $flags = $p && in_array($p->status->value, ['approved', 'active'], true) ? app(ProgressSummary::class)->forPlacement($p)['flags'] : [];
                    $rows[] = [$e->id, $names[$e->id], $e->status->value, $p?->status->value ?? 'unplaced', $hours, round($minutes / 60, 2), $hours === null ? null : max(0, round($hours - $minutes / 60, 2)), implode('; ', array_column($flags, 'description'))];
                    $owners[] = $e->id;
                }
                break;
            case 'hours':
                $columns = ['placement_id', 'student', 'work_date', 'time_in_utc', 'time_out_utc', 'status', 'certified_minutes'];
                foreach (TimeLog::whereIn('placement_id', $placements->pluck('id'))->orderBy('work_date')->orderBy('id')->get() as $log) {
                    $p = $placements->firstWhere('id', $log->placement_id);
                    $rows[] = [$p->id, $names[$p->student_enrollment_id], $log->work_date->toDateString(), $log->time_in?->toIso8601String(), $log->time_out?->toIso8601String(), $log->status->value, $log->status->value === 'verified' ? $log->credited_minutes : null];
                    $owners[] = $p->student_enrollment_id;
                }
                break;
            case 'requirements':
                $columns = ['enrollment_id', 'student', 'requirement', 'kind', 'required', 'status', 'revision_or_attended_on'];
                foreach ($enrollments as $e) {
                    foreach ($term->requirements()->with('requirementType')->get() as $r) {
                        if ($r->requirementType->kind === 'event') {
                            $a = EventAttendance::where('student_enrollment_id', $e->id)->where('program_term_requirement_id', $r->id)->first();
                            $status = $a?->confirmed_at ? 'confirmed' : ($a ? 'awaiting_confirmation' : 'not_attended');
                            $detail = $a?->attended_on?->toDateString();
                        } else {
                            $s = $e->requirementSubmissions()->where('program_term_requirement_id', $r->id)->latest('revision')->first();
                            $status = $s?->status->value ?? 'not_submitted';
                            $detail = $s?->revision;
                        }
                        $rows[] = [$e->id, $names[$e->id], $r->requirementType->name, $r->requirementType->kind, $r->is_required ? 'yes' : 'no', $status, $detail];
                        $owners[] = $e->id;
                    }
                }
                break;
            case 'evaluation':
                $columns = ['evaluation_id', 'student', 'host', 'period', 'rubric', 'rubric_version', 'weighted_percentage', 'submitted_at'];
                foreach (Evaluation::whereIn('placement_id', $placements->pluck('id'))->where('status', 'submitted')->where('period', 'not like', EvaluationRubric::HTE_PERIOD.'%')->with(['evaluationRubric.criteria', 'scores'])->orderBy('id')->get() as $evaluation) {
                    $p = $placements->firstWhere('id', $evaluation->placement_id);
                    $rows[] = [$evaluation->id, $names[$p->student_enrollment_id], $p->hostEstablishment->name, $evaluation->period, $evaluation->evaluationRubric->name, $evaluation->evaluationRubric->version, app(EvaluationScoring::class)->percentage($evaluation), $evaluation->submitted_at?->toIso8601String()];
                    $owners[] = $p->student_enrollment_id;
                }
                break;
            case 'recommendation':
                $columns = ['recommendation_id', 'student', 'host_at_generation', 'opportunity_at_generation', 'similarity', 'straight_line_km', 'capacity_at_generation', 'moa_at_generation', 'model', 'model_version', 'generated_at'];
                foreach ($enrollments as $e) {
                    $generation = DB::table('recommendation_generations')->where('student_enrollment_id', $e->id)->orderByDesc('id')->value('generation_id');
                    if (! $generation) {
                        continue;
                    }
                    foreach (Recommendation::where('generation_id', $generation)->where('student_enrollment_id', $e->id)->orderBy('rank')->get() as $r) {
                        $rows[] = [$r->id, $names[$e->id], $r->snapshot['host_name'] ?? null, $r->snapshot['opportunity_title'] ?? null, $r->similarity_score, $r->distance_km, $r->capacity_at_time, $r->moa_status_at_time, $r->snapshot['model_name'] ?? null, $r->snapshot['model_version'] ?? null, $r->generated_at->toIso8601String()];
                        $owners[] = $e->id;
                    }
                }
                break;
            case 'summary':
                $columns = ['program', 'term', 'enrollments', 'students_with_current_or_completed_placement', 'approved', 'active', 'completed', 'required_ojt_hours'];
                $rows[] = [$term->program->code, $term->academicTerm->name, $enrollments->count(), $placements->whereIn('status', [PlacementStatus::Approved, PlacementStatus::Active, PlacementStatus::Completed])->pluck('student_enrollment_id')->unique()->count(), $placements->where('status', PlacementStatus::Approved)->count(), $placements->where('status', PlacementStatus::Active)->count(), $placements->where('status', PlacementStatus::Completed)->count(), $term->program->required_ojt_hours];
                $owners[] = null;
                break;
            case 'terminal':
                // OJT terminal report: one line per student with where they trained, hours, outcome and the evaluations.
                $columns = ['student_number', 'student', 'host', 'supervisor', 'starts_on', 'ends_on', 'required_hours', 'certified_hours',
                    'outcome', 'supervisor_rating_of_5', 'supervisor_signed', 'coordinator_signed', 'company_evaluated_by_intern'];
                $hours = $term->program->required_ojt_hours;
                // Programs with rotation areas (Program features) also show how many the intern covered.
                $areas = ProgramFeatures::for($term)['rotation_areas'];
                if ($areas !== []) {
                    $columns[] = 'areas_covered';
                }
                foreach ($enrollments as $e) {
                    $p = $placements->where('student_enrollment_id', $e->id)->last();
                    $minutes = $certified[$e->id] ?? 0;
                    $submitted = $p ? Evaluation::where('placement_id', $p->id)->where('status', 'submitted')->with(['evaluationRubric.criteria', 'scores'])->orderBy('id')->get() : collect();
                    $final = $submitted->reject(fn ($ev) => EvaluationRubric::isHtePeriod($ev->period))->last();
                    $percentage = $final ? app(EvaluationScoring::class)->percentage($final) : null;
                    $rows[] = [$e->student?->student_number, $names[$e->id], $p?->hostEstablishment?->name, $p?->supervisor?->name,
                        $p?->starts_on?->toDateString(), $p?->ends_on?->toDateString(), $hours, round($minutes / 60, 2),
                        $p ? $p->status->value : 'not placed', $percentage === null ? null : round($percentage / 100 * 5, 2),
                        $final ? (isset($final->form_details['supervisor_signed_by']) ? 'yes' : 'no') : null,
                        $final ? (isset($final->form_details['coordinator_signed_by']) ? 'yes' : 'no') : null,
                        $p ? ($submitted->contains(fn ($ev) => EvaluationRubric::isHtePeriod($ev->period)) ? 'yes' : 'no') : null];
                    if ($areas !== []) {
                        $rows[array_key_last($rows)][] = $p ? count(array_intersect($areas, $p->rotation_areas_done['areas'] ?? [])).' of '.count($areas) : null;
                    }
                    $owners[] = $e->id;
                }
                break;
            default: abort(422, 'Unsupported report kind.');
        }

        $synthetic = $enrollments->pluck('is_synthetic', 'id')->map(fn ($v) => (bool) $v);
        $containsSynthetic = $includeSynthetic && $synthetic->contains(true);
        if ($containsSynthetic) {
            $columns[] = 'test_record';
            foreach ($rows as $i => $row) {
                $rows[$i][] = $owners[$i] === null ? 'includes test data' : ($synthetic[$owners[$i]] ? 'yes' : 'no');
            }
        }

        return ['program' => $term->program->code, 'term' => $term->academicTerm->name, 'generated_at' => now()->toIso8601String(), 'contains_synthetic' => $containsSynthetic, 'columns' => $columns, 'rows' => $rows];
    }
}
