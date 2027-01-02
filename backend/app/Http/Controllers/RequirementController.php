<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Enums\Role;
use App\Models\Document;
use App\Models\EventAttendance;
use App\Models\ProgramTerm;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Services\Audit;
use App\Services\Endorsements;
use App\Services\RequirementReviewService;
use App\Services\StudentAccess;
use App\Services\WeeklyReports;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

class RequirementController extends Controller
{
    public function configuration(Request $request)
    {
        $user = $request->user();
        abort_unless($user->hasPermission(Permission::ManageAcademicRecords) || $user->hasPermission(Permission::ReviewRequirements), 403);
        $terms = ProgramTerm::with(['program:id,code,name', 'academicTerm:id,code,name,is_active', 'requirements.requirementType'])
            ->where('program_terms.is_synthetic', SyntheticData::testView($request));
        if ($user->role !== Role::Admin) {
            $terms->whereIn('program_id', $user->programs()->select('programs.id'));
        }

        return response()->json(['program_terms' => $terms->get(), 'types' => RequirementType::where('is_active', true)->orderBy('name')->get(['id', 'name', 'kind', 'coordinator_provided'])]);
    }

    public function index(Request $request, int $enrollment)
    {
        abort_unless(in_array($request->user()->role, [Role::Student, Role::Coordinator, Role::Admin], true), 403);
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        $requirements = $student->programTerm->requirements()->with('requirementType')->get();
        $submissions = $student->requirementSubmissions()->with(['document', 'reviews'])->orderByDesc('revision')->get();

        // The endorsement letter is provided by the coordinator for the group: its status comes from the letter
        // that covers this student, not from any file the student uploaded earlier.
        $letter = Endorsements::covering($student->id);

        return response()->json(['requirements' => $requirements, 'submissions' => $submissions,
            'attendances' => EventAttendance::where('student_enrollment_id', $student->id)->get(),
            'endorsement' => $letter ? ['id' => $letter->id, 'received_on' => $letter->received_on?->toDateString(),
                'file_name' => $letter->document?->original_name, 'file_mime' => $letter->document?->mime_type] : null,
            // Uploaded by the coordinator but still waiting for the Dean: shown as "Waiting for the Dean".
            // Finished internship with every weekly report approved: the reports themselves meet this requirement.
            'weekly_reports_done_on' => WeeklyReports::completedOn([$student->id])[$student->id] ?? null,
            'endorsement_waiting_on' => $letter ? null : (Endorsements::waitingOn([$student->id])[$student->id] ?? null),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    /** A unique code for a requirement typed by a coordinator, for example "drug-test-2". */
    private function newCode(string $name): string
    {
        $base = mb_substr(Str::slug($name) ?: 'requirement', 0, 50);
        $code = $base;
        for ($i = 2; RequirementType::where('code', $code)->exists(); $i++) {
            $code = $base.'-'.$i;
        }

        return $code;
    }

    public function configure(Request $request, int $programTerm)
    {
        $term = ProgramTerm::findOrFail($programTerm);
        $user = $request->user();
        abort_unless(($user->role === Role::Admin && $user->hasPermission(Permission::ManageAcademicRecords))
            || ($user->hasPermission(Permission::ReviewRequirements) && $user->isAssignedToProgramTerm($term->id)), 403);
        $data = $request->validate([
            'requirement_type_id' => ['required_without:new_type_name', 'nullable', 'integer', 'exists:requirement_types,id'],
            // Not in the list: the coordinator types a new one (a document to upload or an event to attend).
            'new_type_name' => ['required_without:requirement_type_id', 'nullable', 'string', 'min:2', 'max:120'],
            'new_type_kind' => ['required_with:new_type_name', 'nullable', 'in:document,event'],
            'is_required' => ['required', 'boolean'], 'required_before_deployment' => ['required', 'boolean'], 'due_at' => ['nullable', 'date'],
            'scheduled_on' => ['nullable', 'date_format:Y-m-d'],
        ], ['new_type_name.required_without' => 'Choose a requirement, or type the name of a new one.']);
        if (empty($data['requirement_type_id'])) {
            $name = preg_replace('/\s+/', ' ', trim($data['new_type_name']));
            // The same name (any capitalisation or spacing) reuses the existing requirement instead of adding a twin.
            $type = RequirementType::whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($name)])->first()
                ?? RequirementType::create(['code' => $this->newCode($name), 'name' => $name, 'kind' => $data['new_type_kind'], 'is_active' => true, 'coordinator_provided' => false]);
            $data['requirement_type_id'] = $type->id;
        }
        unset($data['new_type_name'], $data['new_type_kind']);
        abort_if(! empty($data['scheduled_on']) && RequirementType::findOrFail($data['requirement_type_id'])->kind !== 'event', 422, 'Only events have a scheduled date.');
        $record = DB::transaction(function () use ($request, $term, $data) {
            $record = $term->requirements()->updateOrCreate(['requirement_type_id' => $data['requirement_type_id']], $data);
            Audit::record($request->user(), 'requirement.configured', $record, $data, $term->program_id);

            return $record;
        });

        return response()->json(['data' => $record]);
    }

    /**
     * Remove a requirement from a program term's list. Refused once any student has submitted a document or
     * recorded attendance for it, so nobody's file or record is lost (make it optional instead).
     */
    public function remove(Request $request, int $programTerm, int $requirement)
    {
        $term = ProgramTerm::findOrFail($programTerm);
        $user = $request->user();
        abort_unless(($user->role === Role::Admin && $user->hasPermission(Permission::ManageAcademicRecords))
            || ($user->hasPermission(Permission::ReviewRequirements) && $user->isAssignedToProgramTerm($term->id)), 403);
        $record = $term->requirements()->findOrFail($requirement);
        abort_if(RequirementSubmission::where('program_term_requirement_id', $record->id)->exists()
            || EventAttendance::where('program_term_requirement_id', $record->id)->exists(), 409,
            'Students have already submitted this requirement, so it cannot be removed. Make it optional instead.');
        DB::transaction(function () use ($request, $term, $record) {
            Audit::record($request->user(), 'requirement.removed', $record, ['requirement_type_id' => $record->requirement_type_id], $term->program_id);
            $record->delete();
        });

        return response()->noContent();
    }

    public function submit(Request $request, int $enrollment)
    {
        $student = StudentAccess::enrollments($request->user())->findOrFail($enrollment);
        Gate::authorize('submitRequirements', $student);
        $data = $request->validate(['requirement_id' => ['required', 'integer'], 'file' => ['required', 'file', 'mimes:pdf,jpg,jpeg,png,docx', 'max:10240']]);
        $requirement = $student->programTerm->requirements()->findOrFail($data['requirement_id']);
        abort_unless($requirement->requirementType->kind === 'document', 422, 'Record attendance for event requirements instead of uploading a file.');
        abort_if($requirement->requirementType->coordinator_provided, 422, 'Your coordinator uploads this letter for your group. You do not need to upload it.');
        $file = $request->file('file');
        $path = $file->store('requirements', 'local');
        abort_unless(is_string($path), 503, 'The document could not be stored. Please try again.');
        try {
            $submission = DB::transaction(function () use ($request, $student, $requirement, $file, $path) {
                StudentEnrollment::whereKey($student->id)->lockForUpdate()->firstOrFail();
                $revision = $student->requirementSubmissions()->where('program_term_requirement_id', $requirement->id)->max('revision') + 1;
                $document = Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path,
                    'original_name' => $file->getClientOriginalName(), 'mime_type' => $file->getMimeType(), 'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath())]);
                $submission = $student->requirementSubmissions()->create([
                    'program_term_id' => $student->program_term_id, 'program_term_requirement_id' => $requirement->id,
                    'document_id' => $document->id, 'revision' => $revision, 'status' => 'submitted', 'submitted_at' => now(),
                ]);
                Audit::record($request->user(), 'requirement.submitted', $submission, ['revision' => $revision], $student->programTerm->program_id);

                return $submission;
            });
        } catch (Throwable $exception) {
            Storage::disk('local')->delete($path);
            throw $exception;
        }

        return response()->json(['data' => $submission->load('document')], 201);
    }

    public function download(Request $request, RequirementSubmission $submission)
    {
        Gate::authorize('view', $submission);
        $document = $submission->document;
        abort_unless(Storage::disk($document->disk)->exists($document->path), 404);

        $headers = ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff'];
        // ?preview=text: the text of a Word file, paragraph by paragraph, for the review dialog (browsers cannot
        // show .docx). Read from the file's XML only; nothing is executed or converted.
        if ($request->query('preview') === 'text') {
            abort_unless($document->mime_type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 422, 'A text preview is only available for Word files.');

            return response()->json(['paragraphs' => self::wordParagraphs(Storage::disk($document->disk)->path($document->path))], headers: $headers);
        }
        // ?inline=1 lets the coordinator preview a PDF or image in the review dialog without downloading it.
        // Other types are always sent as a download.
        if ($request->boolean('inline') && in_array($document->mime_type, ['application/pdf', 'image/png', 'image/jpeg'], true)) {
            return Storage::disk($document->disk)->response($document->path, $document->original_name,
                $headers + ['Content-Type' => $document->mime_type], 'inline');
        }

        return Storage::disk($document->disk)->download($document->path, $document->original_name, $headers);
    }

    /** Paragraph texts of a .docx (word/document.xml), at most 400 paragraphs. Empty if the file cannot be read. */
    public static function wordParagraphs(string $path): array
    {
        $zip = new \ZipArchive;
        if ($zip->open($path) !== true) {
            return [];
        }
        $xml = $zip->getFromName('word/document.xml');
        $zip->close();
        if (! is_string($xml) || strlen($xml) > 20_000_000) {
            return [];
        }
        $paragraphs = [];
        foreach (preg_split('#</w:p>#', $xml) as $chunk) {
            $chunk = preg_replace(['#<w:tab/>#', '#<w:br[^>]*/>#'], ['	', '
'], $chunk);
            $text = trim(html_entity_decode(strip_tags($chunk), ENT_QUOTES | ENT_XML1, 'UTF-8'));
            if ($text !== '') {
                $paragraphs[] = $text;
            }
            if (count($paragraphs) >= 400) {
                break;
            }
        }

        return $paragraphs;
    }

    public function review(Request $request, RequirementSubmission $submission)
    {
        return response()->json(['data' => RequirementReviewService::review($request->user(), $submission, $request->all())]);
    }
}
