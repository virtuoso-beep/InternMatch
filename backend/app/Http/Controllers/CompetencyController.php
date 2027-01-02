<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Jobs\RefreshSemanticEmbedding;
use App\Models\Competency;
use App\Models\Program;
use App\Models\Student;
use App\Services\Audit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class CompetencyController extends Controller
{
    private function student(Request $request): Student
    {
        abort_unless($request->user()->role === Role::Student, 403);

        return $request->user()->student()->firstOrFail();
    }

    public function index(Request $request)
    {
        $student = $this->student($request);
        $programs = Program::query()->whereHas('programTerms.enrollments', fn ($query) => $query
            ->where('student_id', $student->id)->where('status', 'enrolled'))->pluck('id');
        $vocabulary = Competency::query()->whereIn('id', DB::table('program_competencies')
            ->whereIn('program_id', $programs)->select('competency_id'))
            // A real student is offered real skills only. The same name is listed once, the real one first.
            ->when(! $student->is_synthetic, fn ($query) => $query->where('is_synthetic', false))
            ->orderBy('is_synthetic')->orderBy('id')->get(['id', 'name'])
            ->unique(fn ($skill) => Competency::nameKey($skill->name))->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values();

        return response()->json(['data' => $student->studentCompetencies()->with(['competency', 'evidence:id,student_competency_id,source'])->get(), 'vocabulary' => $vocabulary]);
    }

    public function store(Request $request)
    {
        $student = $this->student($request);
        $data = $request->validate([
            'competency_id' => ['required_without:name', 'nullable', 'integer', 'exists:competencies,id'],
            // A skill that is not in the program's list: the student types it (letters, numbers and simple marks).
            'name' => ['required_without:competency_id', 'nullable', 'string', 'min:2', 'max:80', 'regex:/^[\p{L}\p{N}][\p{L}\p{N} .,&+#\/()\'-]*$/u'],
            'level' => ['required', 'integer', 'between:0,100'],
        ], ['name.regex' => 'Use letters, numbers and simple marks only.', 'name.min' => 'Type at least 2 letters.']);
        $record = DB::transaction(function () use ($student, $data, $request) {
            // Lock the owner to serialize concurrent edits to a student's competency set.
            Student::query()->whereKey($student->id)->lockForUpdate()->firstOrFail();
            if (empty($data['competency_id'])) {
                $data['competency_id'] = $this->ownSkill($student, (string) $data['name'])->id;
            }
            $skill = Competency::findOrFail($data['competency_id']);
            // A skill the student already has under the same name is updated, never listed twice.
            $data['competency_id'] = $student->studentCompetencies()->with('competency:id,name')->get()
                ->sortByDesc(fn ($item) => $item->competency_id === $skill->id)
                ->first(fn ($item) => Competency::nameKey($item->competency->name) === Competency::nameKey($skill->name))->competency_id ?? $skill->id;
            if ($skill->is_synthetic && ! $student->is_synthetic && ! $student->studentCompetencies()->where('competency_id', $data['competency_id'])->exists()) {
                throw ValidationException::withMessages(['competency_id' => 'Choose a skill from the list.']);
            }
            unset($data['name']);
            $record = $student->studentCompetencies()->updateOrCreate(['competency_id' => $data['competency_id']], ['level' => $data['level']]);
            Audit::record($request->user(), 'student.competency_saved', $record, $data);

            return $record;
        });

        if (config('matching.enabled')) {
            RefreshSemanticEmbedding::dispatch('student', $student->id)->afterCommit();
        }

        return response()->json(['data' => $record->load('competency')]);
    }

    /**
     * A skill the student typed: an existing skill with the same name is reused; otherwise a new one is made with a
     * STU- code. STU- skills are never added to a program's list and are left out of the coordinator's skill pickers.
     */
    private function ownSkill(Student $student, string $name): Competency
    {
        $name = preg_replace('/\s+/u', ' ', trim($name));
        $same = Competency::query()->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
            // A test student's skill is never given to a real student.
            ->whereIn('is_synthetic', $student->is_synthetic ? [0, 1] : [0])->orderBy('id')->first();
        if ($same) {
            return $same;
        }
        $skill = new Competency(['code' => 'STU-'.Str::upper(Str::random(10)), 'name' => $name, 'description' => 'Added by a student.', 'is_active' => true]);
        $skill->forceFill(['is_synthetic' => (bool) $student->is_synthetic])->save();

        return $skill;
    }

    public function destroy(Request $request, int $competency)
    {
        $student = $this->student($request);
        DB::transaction(function () use ($student, $competency, $request) {
            $record = $student->studentCompetencies()->lockForUpdate()->findOrFail($competency);
            abort_if($record->evidence()->exists(), 409, 'This competency has evidence attached and cannot be deleted.');
            Audit::record($request->user(), 'student.competency_deleted', $record, ['competency_id' => $record->competency_id]);
            $record->delete();
        });

        if (config('matching.enabled')) {
            RefreshSemanticEmbedding::dispatch('student', $student->id)->afterCommit();
        }

        return response()->noContent();
    }
}
