<?php

namespace App\Http\Controllers;

use App\Enums\PlacementStatus;
use App\Enums\Role;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Notifications\PortalNotification;
use App\Services\Audit;
use App\Services\EvaluationScoring;
use App\Services\PlacementAccess;
use App\Services\Signatures;
use Dompdf\Dompdf;
use Dompdf\Options;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class EvaluationController extends Controller
{
    public function index(Request $request, int $placement, EvaluationScoring $scoring)
    {
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        $evaluations = $record->evaluations()->where(fn ($query) => $query->where('status', 'submitted')->orWhere('evaluator_id', $request->user()->id))
            // The coordinator's evaluation of the company is shown on the company's page, not on one intern's.
            ->where('period', '<>', EvaluationRubric::HTE_COORDINATOR_PERIOD)
            // The intern's rating of the company is for the university, not for the company's supervisor.
            ->when($request->user()->role === Role::Supervisor, fn ($query) => $query->where('period', 'not like', EvaluationRubric::HTE_PERIOD.'%'))
            ->with(['evaluationRubric.criteria', 'scores', 'evaluator:id,name'])->orderBy('period')->get();
        foreach ($evaluations as $evaluation) {
            $evaluation->setAttribute('weighted_percentage', $scoring->percentage($evaluation));
        }

        return response()->json([
            'data' => $evaluations,
            // The supervisor's form for this program (F-13050-010 for BS Accountancy).
            'rubric' => EvaluationRubric::with('criteria')->find($record->studentEnrollment->programTerm->program->evaluation_rubric_id),
            // The official HTE evaluation the intern fills in about the company (F-13050-026).
            'hte_rubric' => $this->hteForm(),
            // What the printed form's blanks are filled with (name, program, company, dates, hours...).
            'context' => $this->context($record),
            'can_evaluate_host' => $request->user()->can('evaluateHost', [Evaluation::class, $record])
                && in_array($record->status, [PlacementStatus::Active, PlacementStatus::Completed, PlacementStatus::Incomplete], true),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    public function save(Request $request, int $placement, EvaluationScoring $scoring)
    {
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        $hte = $request->input('form') === 'hte';
        Gate::authorize($hte ? 'evaluateHost' : 'create', [Evaluation::class, $record]);
        $open = $hte ? [PlacementStatus::Active, PlacementStatus::Completed, PlacementStatus::Incomplete] : [PlacementStatus::Active, PlacementStatus::Completed];
        abort_unless(in_array($record->status, $open, true), 422, 'The internship must be active or completed.');
        if ($hte) {
            // One HTE evaluation per placement, kept apart from the supervisor's periods.
            $request->merge(['period' => EvaluationRubric::HTE_PERIOD]);
        }
        $data = $request->validate([
            'form' => ['nullable', Rule::in(['student', 'hte'])],
            'period' => ['required', 'string', 'max:60'], 'status' => ['required', Rule::in(['draft', 'submitted'])],
            'comments' => ['nullable', 'string', 'max:10000'], 'scores' => ['required', 'array', 'min:1', 'max:100'],
            'scores.*.criterion_id' => ['required', 'integer', 'distinct'], 'scores.*.score' => ['required', 'numeric', 'min:0', 'decimal:0,2'],
            'scores.*.comments' => ['nullable', 'string', 'max:3000'],
            // The blanks of the printed form that are not ratings.
            'details' => ['nullable', 'array'],
            'details.course' => ['nullable', 'string', 'max:255'], 'details.department' => ['nullable', 'string', 'max:255'],
            'details.subject' => ['nullable', 'string', 'max:255'], 'details.company_department' => ['nullable', 'string', 'max:255'],
            'details.duration' => ['nullable', 'string', 'max:255'], 'details.hours' => ['nullable', 'string', 'max:30'],
            'details.semester' => ['nullable', 'string', 'max:60'], 'details.school_year' => ['nullable', 'string', 'max:30'],
            'details.hte_supervisor' => ['nullable', 'string', 'max:255'], 'details.coordinator' => ['nullable', 'string', 'max:255'],
            'details.tasks' => ['nullable', 'array', 'max:7'],
            'details.tasks.*.task' => ['nullable', 'string', 'max:255'], 'details.tasks.*.hours' => ['nullable', 'numeric', 'min:0', 'max:2000'],
            'details.tasks.*.rating' => ['nullable', 'integer', 'min:1', 'max:5'],
        ]);
        $data['details'] = $this->cleanDetails($data['details'] ?? null);
        abort_if(! $hte && EvaluationRubric::isHtePeriod($data['period']), 422, 'This period name is reserved for the HTE evaluation.');
        $evaluation = DB::transaction(function () use ($request, $record, $data, $hte) {
            StudentEnrollment::whereKey($record->student_enrollment_id)->lockForUpdate()->firstOrFail();
            $evaluation = $record->evaluations()->where('period', $data['period'])->first();
            if ($evaluation) {
                Gate::authorize('update', $evaluation);
            } else {
                $rubric = $hte ? $this->hteForm()
                    : EvaluationRubric::with('criteria')->where('is_active', true)->find($record->studentEnrollment->programTerm->program->evaluation_rubric_id);
                abort_unless($rubric, 422, $hte ? 'The official HTE evaluation form (F-13050-026) is not set up.' : 'No confirmed program evaluation rubric has been configured.');
                $evaluation = new Evaluation(['placement_id' => $record->id, 'evaluation_rubric_id' => $rubric->id, 'evaluator_id' => $request->user()->id, 'period' => $data['period']]);
            }
            $criteria = $evaluation->evaluationRubric->criteria->keyBy('id');
            // F-13050-010 Section I: its rating is the mean of the ratings written on the task lines.
            $rated = collect($data['details']['tasks'] ?? [])->pluck('rating')->filter();
            $sectionOne = $criteria->first(fn ($criterion) => str_starts_with($criterion->name, 'I. '));
            if ($sectionOne && $rated->isNotEmpty()) {
                $data['scores'] = collect($data['scores'])->reject(fn ($score) => (int) $score['criterion_id'] === $sectionOne->id)
                    ->push(['criterion_id' => $sectionOne->id, 'score' => round($rated->avg(), 2), 'comments' => null])->values()->all();
            }
            foreach ($data['scores'] as $score) {
                $criterion = $criteria->get($score['criterion_id']);
                if (! $criterion || $score['score'] > (float) $criterion->max_score) {
                    throw ValidationException::withMessages(['scores' => 'Every score must belong to the assigned rubric and be within its scale.']);
                }
            }
            if ($data['status'] === 'submitted' && count($data['scores']) !== $criteria->count()) {
                throw ValidationException::withMessages(['scores' => 'Score every rubric criterion before submitting.']);
            }
            $details = $data['details'] ?? [];
            $before = $evaluation->form_details ?? [];
            // Signatures are never taken from the request: they come from the signer's saved signature.
            foreach (self::SIGNATURE_KEYS as $key) {
                unset($details[$key]);
                if (isset($before[$key])) {
                    $details[$key] = $before[$key];
                }
            }
            // A correction note stays while the form is a draft and goes away once it is submitted again.
            if ($data['status'] === 'submitted') {
                unset($details['returned_reason'], $details['returned_by'], $details['returned_at']);
            }
            // The HTE supervisor's saved signature goes on F-13050-010 when they submit it.
            $saved = ! $hte && $data['status'] === 'submitted' && $request->user()->role === Role::Supervisor
                ? Signatures::current($request->user()) : null;
            if ($saved) {
                $details['supervisor_signature_id'] = $saved->id;
                $details['supervisor_signed_by'] = $request->user()->name;
                $details['supervisor_signed_at'] = now()->toIso8601String();
            }
            $evaluation->fill(['status' => $data['status'], 'comments' => $data['comments'] ?? null, 'form_details' => $details === [] ? null : $details, 'submitted_at' => $data['status'] === 'submitted' ? now() : null])->save();
            // Only when there are scores to replace: clearing none locks the table's end and makes two supervisors
            // who submit at the same moment block each other.
            if (! $evaluation->wasRecentlyCreated) {
                $evaluation->scores()->delete();
            }
            foreach ($data['scores'] as $score) {
                $evaluation->scores()->create(['evaluation_rubric_id' => $evaluation->evaluation_rubric_id, 'evaluation_criterion_id' => $score['criterion_id'], 'score' => $score['score'], 'comments' => $score['comments'] ?? null]);
            }
            Audit::record($request->user(), 'evaluation.saved', $evaluation, ['status' => $data['status'], 'rubric_id' => $evaluation->evaluation_rubric_id], $record->studentEnrollment->programTerm->program_id);
            if ($data['status'] === 'submitted' && ! $hte) {
                $record->studentEnrollment->student->user?->notify(new PortalNotification('Supervisor evaluation submitted', 'Your '.$data['period'].' evaluation has been submitted.'));
            }
            if ($data['status'] === 'submitted') {
                // The submitted form goes to the program's practicum coordinators for review and countersigning.
                $student = $record->studentEnrollment->student->user?->name ?? 'an intern';
                foreach ($record->studentEnrollment->programTerm->program->coordinators()->where('users.status', 'active')->get() as $coordinator) {
                    $coordinator->notify(new PortalNotification(
                        $hte ? 'Company evaluation submitted' : 'Intern evaluation submitted',
                        $request->user()->name.' submitted the '.($hte ? 'company evaluation (F-13050-026)' : $data['period'].' evaluation (F-13050-010)').' for '.$student.'.',
                        ['placement_id' => $record->id, 'evaluation_id' => $evaluation->id],
                    ));
                }
            }

            return $evaluation->load(['scores', 'evaluationRubric.criteria']);
        }, 3);
        $evaluation->setAttribute('weighted_percentage', $scoring->percentage($evaluation));

        return response()->json(['data' => $evaluation]);
    }

    /**
     * The UM OJT Coordinator countersigns a submitted F-13050-010 with their saved signature.
     * Signing again (after replacing the saved signature) puts the new one on the form.
     */
    public function sign(Request $request, int $placement, int $evaluation)
    {
        $role = $request->user()->role;
        abort_unless(in_array($role, [Role::Coordinator, Role::Supervisor], true), 403, 'Only the HTE supervisor and the practicum coordinator sign the evaluation.');
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        $item = $record->evaluations()->with('evaluationRubric')->findOrFail($evaluation);
        abort_unless($item->status->value === 'submitted', 422, 'Only a submitted evaluation can be signed.');
        abort_unless($item->evaluationRubric->code === EvaluationRubric::STUDENT_FORM, 422, 'Only the Individual Practicum Evaluation (F-13050-010) has a coordinator signature line.');
        // A supervisor signs only the evaluation they wrote themselves.
        abort_if($role === Role::Supervisor && $item->evaluator_id !== $request->user()->id, 403, 'You can only sign an evaluation you filled in.');
        $saved = Signatures::current($request->user());
        abort_unless($saved, 422, 'Save your signature first in My profile, then sign.');
        $who = $role === Role::Supervisor ? 'supervisor' : 'coordinator';
        $details = $item->form_details ?? [];
        $details[$who.'_signature_id'] = $saved->id;
        $details[$who.'_signed_by'] = $request->user()->name;
        $details[$who.'_signed_at'] = now()->toIso8601String();
        $item->forceFill(['form_details' => $details])->save();
        Audit::record($request->user(), $who === 'supervisor' ? 'evaluation.signed' : 'evaluation.countersigned', $item, ['period' => $item->period, 'signature_version' => $saved->id], $record->studentEnrollment->programTerm->program_id);

        return response()->json(['data' => ['signed_as' => $who, 'signed_by' => $details[$who.'_signed_by'], 'signed_at' => $details[$who.'_signed_at']]]);
    }

    /**
     * Opens a submitted evaluation for changes again.
     * The person who filled it in can do this until the coordinator countersigns it.
     * The practicum coordinator can return it for correction, with a reason, at any time before the internship is Completed.
     * Signatures are removed, because the signed content will change; it is signed again after it is submitted.
     */
    public function reopen(Request $request, int $placement, int $evaluation)
    {
        $user = $request->user();
        $record = PlacementAccess::query($user)->findOrFail($placement);
        $item = $record->evaluations()->with('evaluationRubric')->findOrFail($evaluation);
        abort_if($item->period === EvaluationRubric::HTE_COORDINATOR_PERIOD, 404);
        abort_unless($item->status->value === 'submitted', 422, 'Only a submitted evaluation can be opened for changes.');
        abort_if($record->status === PlacementStatus::Completed, 422, 'The internship is already Completed, so its evaluations are final.');
        $details = $item->form_details ?? [];
        if ($user->role === Role::Coordinator) {
            $reason = trim((string) $request->validate(['reason' => ['required', 'string', 'min:3', 'max:1000']])['reason']);
            $details['returned_reason'] = $reason;
            $details['returned_by'] = $user->name;
            $details['returned_at'] = now()->toIso8601String();
        } else {
            abort_unless($item->evaluator_id === $user->id, 403, 'Only the person who filled in this evaluation can edit it.');
            $hte = $item->evaluationRubric?->code === EvaluationRubric::HTE_FORM;
            Gate::authorize($hte ? 'evaluateHost' : 'create', [Evaluation::class, $record]);
            abort_if(! empty($details['coordinator_signed_by']), 422, 'The coordinator has already countersigned this evaluation. Ask the coordinator to return it for correction.');
        }
        foreach (['supervisor_signature_id', 'supervisor_signed_by', 'supervisor_signed_at', 'coordinator_signature_id', 'coordinator_signed_by', 'coordinator_signed_at', 'supervisor_signature', 'coordinator_signature'] as $key) {
            unset($details[$key]);
        }
        $item->forceFill(['status' => 'draft', 'submitted_at' => null, 'form_details' => $details === [] ? null : $details])->save();
        $program = $record->studentEnrollment->programTerm->program_id;
        if ($user->role === Role::Coordinator) {
            Audit::record($user, 'evaluation.returned', $item, ['period' => $item->period, 'reason' => $details['returned_reason']], $program);
            $item->evaluator?->notify(new PortalNotification('Evaluation returned for correction', 'The practicum coordinator returned the '.($item->period === EvaluationRubric::HTE_PERIOD ? 'company evaluation' : $item->period.' evaluation').': '.$details['returned_reason'], ['placement_id' => $record->id, 'evaluation_id' => $item->id]));
        } else {
            Audit::record($user, 'evaluation.reopened', $item, ['period' => $item->period], $program);
        }

        return response()->json(['data' => ['status' => 'draft']]);
    }

    /** Form keys that only the server writes. */
    private const SIGNATURE_KEYS = ['supervisor_signature_id', 'supervisor_signed_by', 'supervisor_signed_at',
        'coordinator_signature_id', 'coordinator_signed_by', 'coordinator_signed_at', 'supervisor_signature', 'coordinator_signature',
        'returned_reason', 'returned_by', 'returned_at'];

    /**
     * The evaluation as the printed UM form (F-13050-010 or F-13050-026), as a PDF. Same access as viewing it.
     * Text is HTML-escaped and dompdf runs with remote resources and PHP disabled.
     */
    public function pdf(Request $request, int $placement, int $evaluation)
    {
        $record = PlacementAccess::query($request->user())->findOrFail($placement);
        $item = $record->evaluations()->with(['evaluationRubric.criteria', 'scores', 'evaluator:id,name'])->findOrFail($evaluation);
        abort_unless($item->status->value === 'submitted' || $item->evaluator_id === $request->user()->id, 404);
        abort_if($request->user()->role === Role::Supervisor && EvaluationRubric::isHtePeriod($item->period), 404);
        abort_if($item->period === EvaluationRubric::HTE_COORDINATOR_PERIOD && ! in_array($request->user()->role, [Role::Coordinator, Role::Admin, Role::Dean], true), 404);
        $hte = $item->evaluationRubric->code === EvaluationRubric::HTE_FORM;
        abort_unless($hte || $item->evaluationRubric->code === EvaluationRubric::STUDENT_FORM, 422, 'Only the official UM forms can be exported as the printed form.');
        $context = $this->context($record);
        $details = self::details($item, $context);
        // The saved signatures are read only here, to draw them on the generated form.
        $details['supervisor_signature'] = Signatures::dataUrl($details['supervisor_signature_id'] ?? null);
        $details['coordinator_signature'] = Signatures::dataUrl($details['coordinator_signature_id'] ?? null);
        $html = view('evaluations.form', [
            'hte' => $hte, 'item' => $item, 'context' => $context, 'details' => $details,
            'scores' => $item->scores->keyBy('evaluation_criterion_id')->map(fn ($score) => (float) $score->score),
            'seal' => 'data:image/png;base64,'.base64_encode((string) file_get_contents(public_path('admin-ui/images/brand/umtc-seal-128.png'))),
            'synthetic' => (bool) $item->is_synthetic,
        ])->render();
        $options = new Options;
        $options->setIsRemoteEnabled(false);
        $options->setIsPhpEnabled(false);
        $options->setIsJavascriptEnabled(false);
        $options->setDefaultFont('DejaVu Sans');
        $dompdf = new Dompdf($options);
        $dompdf->loadHtml($html, 'UTF-8');
        $dompdf->setPaper([0, 0, 612, 936]); // Long bond paper (8.5 x 13 in), as the forms are printed.
        $dompdf->render();
        $name = ($hte ? 'F-13050-026 HTE Evaluation' : 'F-13050-010 Individual Practicum Evaluation').' - '.$context['student_name'];

        return response($dompdf->output(), 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => ($request->boolean('inline') ? 'inline' : 'attachment').'; filename="'.preg_replace('/[^A-Za-z0-9 .,\-]/', '', $name).'.pdf"',
            'Cache-Control' => 'no-store',
        ]);
    }

    /** The printed form's header values for this internship. */
    private function context(Placement $record): array
    {
        $record->loadMissing(['studentEnrollment.student.user', 'studentEnrollment.programTerm.program.coordinators', 'studentEnrollment.programTerm.academicTerm', 'hostEstablishment', 'supervisor']);
        $program = $record->studentEnrollment->programTerm->program;
        $term = $record->studentEnrollment->programTerm->academicTerm;
        $minutes = $record->certified_minutes ?? (int) $record->timeLogs()->where('status', 'verified')->sum('credited_minutes');
        $semester = preg_match('/(First|Second|1st|2nd)\s+Semester|Summer/i', (string) $term?->name, $match) ? $match[0] : (string) $term?->name;
        $cluster = trim((string) preg_replace('/^[A-Z]+\s*-\s*/', '', (string) $program->cluster));
        $date = fn ($value) => $value?->format('F j, Y');

        return [
            'student_name' => (string) ($record->studentEnrollment->student->user?->name ?? 'Archived student account'),
            'student_number' => (string) $record->studentEnrollment->student->student_number,
            'college' => $cluster !== '' ? 'Department of '.$cluster : 'UM Tagum College',
            'branch' => 'Tagum',
            'program' => $program->name,
            'program_code' => $program->code,
            'hte_name' => (string) $record->hostEstablishment?->name,
            // The city is added only when the address does not already name it.
            'hte_address' => $this->address($record),
            'semester' => $semester,
            'school_year' => (string) $term?->academic_year,
            'duration' => collect([$date($record->starts_on), $date($record->ends_on)])->filter()->implode(' to '),
            'hours' => rtrim(rtrim(number_format($minutes / 60, 2, '.', ''), '0'), '.'),
            'supervisor' => (string) ($record->supervisor?->name ?? ''),
            'coordinator' => (string) ($program->coordinators->first()?->name ?? ''),
        ];
    }

    private function address(Placement $record): string
    {
        $address = trim((string) $record->hostEstablishment?->address);
        $city = trim((string) $record->hostEstablishment?->city);

        return $city !== '' && ! str_contains(strtolower($address), strtolower($city)) ? trim($address.', '.$city, ', ') : $address;
    }

    /** Stored blanks, with the internship's own values where nothing was written. */
    public static function details(Evaluation $item, array $context): array
    {
        $stored = array_filter($item->form_details ?? [], fn ($value) => $value !== null && $value !== '' && $value !== []);

        return array_merge([
            'course' => 'Practicum', 'department' => '', 'subject' => 'Practicum', 'company_department' => '',
            'semester' => $context['semester'], 'school_year' => $context['school_year'], 'duration' => $context['duration'],
            'hours' => $context['hours'], 'hte_supervisor' => $context['supervisor'], 'coordinator' => $context['coordinator'], 'tasks' => [],
        ], $stored);
    }

    private function cleanDetails(?array $details): ?array
    {
        if ($details === null) {
            return null;
        }
        $details['tasks'] = collect($details['tasks'] ?? [])
            ->map(fn ($line) => ['task' => trim((string) ($line['task'] ?? '')),
                'hours' => isset($line['hours']) && $line['hours'] !== '' ? (float) $line['hours'] : null,
                'rating' => isset($line['rating']) && $line['rating'] !== '' ? (int) $line['rating'] : null])
            ->filter(fn ($line) => $line['task'] !== '' || $line['hours'] !== null || $line['rating'] !== null)->values()->all();

        return array_map(fn ($value) => is_string($value) ? trim($value) : $value, $details);
    }

    private function hteForm(): ?EvaluationRubric
    {
        return EvaluationRubric::with('criteria')->where('code', EvaluationRubric::HTE_FORM)->where('is_active', true)->orderByDesc('version')->first();
    }
}
