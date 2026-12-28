<?php

namespace App\Http\Controllers;

use App\Models\AcademicTerm;
use App\Services\StudentAccess;
use App\Services\TermTransfer;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;

/** Student profiles → History: Move to next term, and Not continuing (coordinators and admins only). */
class EnrollmentTermController extends Controller
{
    /** The terms the selected students can be moved to (GET enrollments/move-targets?enrollment_ids[]=). */
    public function targets(Request $request)
    {
        TermTransfer::authorize($request->user());
        $data = $request->validate(['enrollment_ids' => ['required', 'array', 'min:1', 'max:500'], 'enrollment_ids.*' => ['integer']]);
        $enrollments = StudentAccess::enrollments($request->user())->with('programTerm.academicTerm')->whereKey($data['enrollment_ids'])->get();
        abort_if($enrollments->isEmpty(), 404);
        // Terms every selected student can go to.
        $common = null;
        foreach ($enrollments->groupBy(fn ($e) => $e->programTerm->academic_term_id.':'.(int) $e->is_synthetic) as $group) {
            $first = $group->first();
            $ids = TermTransfer::targets($first->programTerm->academicTerm, (bool) $first->is_synthetic)->pluck('id');
            $common = $common === null ? $ids : $common->intersect($ids);
        }
        $current = AcademicCalendar::current(AcademicTerm::query()->whereNull('archived_at')->where('is_synthetic', SyntheticData::testView($request))->get());

        return response()->json(['data' => AcademicTerm::query()->whereKey($common?->values() ?? [])->orderBy('starts_on')->get()->map(fn (AcademicTerm $term) => [
            'id' => $term->id,
            'label' => AcademicCalendar::label($term, true),
            'kind' => ! $term->is_active || ($term->ends_on && $term->ends_on->toDateString() < AcademicCalendar::today()) ? 'ended'
                : ($term->id === $current?->id ? 'current' : ($term->starts_on && $term->starts_on->toDateString() > AcademicCalendar::today() ? 'upcoming' : 'current')),
            'is_synthetic' => (bool) $term->is_synthetic,
        ])->values()], headers: ['Cache-Control' => 'no-store']);
    }

    public function move(Request $request)
    {
        TermTransfer::authorize($request->user());
        $data = $request->validate(['enrollment_ids' => ['required', 'array', 'min:1', 'max:500'], 'enrollment_ids.*' => ['integer', 'distinct'],
            'academic_term_id' => ['required', 'integer']]);
        $target = AcademicTerm::query()->whereNull('archived_at')->findOrFail($data['academic_term_id']);
        $enrollments = StudentAccess::enrollments($request->user())->whereKey($data['enrollment_ids'])->get();
        abort_if($enrollments->count() !== count($data['enrollment_ids']), 404, 'One or more students were not found.');
        $result = TermTransfer::move($request->user(), $enrollments, $target);

        return response()->json(['data' => $result, 'term' => AcademicCalendar::label($target)]);
    }

    public function notContinuing(Request $request, int $enrollment)
    {
        TermTransfer::authorize($request->user());
        $data = $request->validate(['reason' => ['required', 'string', 'min:3', 'max:500']]);
        $record = StudentAccess::enrollments($request->user())->findOrFail($enrollment);

        return response()->json(['data' => TermTransfer::notContinuing($request->user(), $record, trim($data['reason']))->only(['id', 'term_outcome', 'term_outcome_reason'])]);
    }
}
