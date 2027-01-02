<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Document;
use App\Models\Endorsement;
use App\Models\HostEstablishment;
use App\Models\Program;
use App\Models\StudentEnrollment;
use App\Services\Audit;
use App\Services\DeanApprovals;
use App\Services\DocumentText;
use App\Services\Endorsements;
use App\Services\HostAccess;
use App\Support\AcademicCalendar;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;

/**
 * Endorsement letters: the coordinator uploads one received letter for a group of students at a host
 * (see Endorsements for who sees what). The student requirement "Endorsement Letter" is completed by it.
 */
class EndorsementController extends Controller
{
    private function present(Endorsement $e): array
    {
        return [
            'id' => $e->id, 'host' => $e->hostEstablishment?->only(['id', 'name', 'city']),
            'program' => $e->program?->code, 'program_id' => $e->program_id, 'term' => $e->academicTerm ? [...$e->academicTerm->only(['id', 'name']), 'label' => AcademicCalendar::label($e->academicTerm)] : null,
            'received_by' => $e->received_by, 'received_on' => $e->received_on?->toDateString(), 'dean_status' => $e->dean_status,
            'file_name' => $e->document?->original_name, 'file_mime' => $e->document?->mime_type,
            'students' => $e->students->map(fn ($s) => ['id' => $s->id, 'name' => $s->student?->user?->name ?? 'Archived student account', 'student_number' => $s->student?->student_number])
                ->sortBy('name', SORT_NATURAL | SORT_FLAG_CASE)->values(),
        ];
    }

    private function load()
    {
        return ['hostEstablishment:id,name,city', 'program:id,code', 'academicTerm:id,name,academic_year', 'document:id,original_name,mime_type',
            'students.student:id,user_id,student_number', 'students.student.user' => fn ($q) => $q->withTrashed()->select('id', 'name')];
    }

    /** A host the coordinator may manage; a test company only while the Test data switch is on (to practise). */
    private function host(Request $request, int $host): HostEstablishment
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);

        $record = HostAccess::query($request->user())->find($host);
        abort_unless($record, 404, 'This company was not found, or it is not one of your companies.');
        abort_if((bool) $record->is_synthetic && SyntheticData::excluded($request), 422, 'This company is test data. Turn the Test data switch on to practise endorsement letters with it.');

        return $record;
    }

    /** A letter the coordinator manages (own program only). */
    private function managed(Request $request, int $endorsement): Endorsement
    {
        abort_unless($request->user()->role === Role::Coordinator, 403);

        return Endorsement::whereIn('program_id', Endorsements::coordinatorPrograms($request->user()))->findOrFail($endorsement);
    }

    /** Coordinator and dean: letters of their programs, for one host or (without a host) all hosts. */
    public function index(Request $request, ?int $host = null)
    {
        // Letters belong to a semester: only the letters of the viewer's environment, with its students only.
        $test = SyntheticData::testView($request);
        $letters = Endorsements::visible($request->user())->when($host, fn ($q) => $q->where('host_establishment_id', $host))
            ->when(! $test, fn ($q) => $q->whereHas('hostEstablishment', fn ($h) => $h->where('is_synthetic', false)))
            ->where(fn ($q) => $q->whereHas('academicTerm', fn ($t) => $t->where('is_synthetic', $test))
                ->orWhereHas('students', fn ($s) => $s->where('student_enrollments.is_synthetic', $test)))
            ->with($this->load())->latest('received_on')->latest('id')->get();
        $letters->each(fn ($e) => $e->setRelation('students', $e->students->where('is_synthetic', $test)->values()));

        return response()->json(['data' => $letters->map(fn ($e) => $this->present($e))->values()], headers: ['Cache-Control' => 'no-store']);
    }

    /** Coordinator: choices for the upload form (own programs, terms, and the students the letter can cover). */
    /**
     * Upload endorsement letter → the PDF is read and the students it names are found (by Student ID, or by first and
     * last name close together, e.g. "SAMPLE, Rico R." or "1Rico R. Sample"). All the coordinator's students of the
     * program are searched, not only the chosen term: when the letter's students are in another term, that term is
     * suggested. The company the letter is addressed to is reported when it is not the chosen one. Nothing is saved.
     */
    public function scan(Request $request, int $host)
    {
        $record = $this->host($request, $host);
        $data = $request->validate(['file' => ['required', 'file', 'mimes:pdf,jpg,jpeg,png,docx', 'max:10240'],
            'program_id' => ['required', 'integer'], 'academic_term_id' => ['required', 'integer']]);
        abort_unless(Endorsements::coordinatorPrograms($request->user())->contains((int) $data['program_id']), 403);
        $test = SyntheticData::testView($request);
        $withTest = false;
        // A PDF is read both ways (its own text and its page pictures), so a student list pasted as a picture is found too.
        $text = DocumentText::readForNames($request->file('file')->getRealPath(), $request->file('file')->getMimeType(), $request->file('file')->getClientOriginalExtension());
        $words = self::words($text);
        $positions = [];
        foreach ($words as $i => $word) {
            $positions[$word][] = $i;
            // A scan sometimes splits a name ("BAY LOSIS"): two neighbouring letter words also count joined,
            // at the place of the first one.
            $next = $words[$i + 1] ?? null;
            if ($next !== null && ! ctype_digit($word) && ! ctype_digit($next) && mb_strlen($word.$next) >= 5) {
                $positions[$word.$next][] = $i;
            }
        }
        // Where a name part appears, allowing small reading mistakes of a blurry scan: one wrong letter in a word of
        // 4-6 letters, two in longer words ("Dagatain" still finds "Dagatan").
        $where = function (string $token) use ($positions): array {
            $found = $positions[$token] ?? [];
            $len = mb_strlen($token);
            if ($len >= 4 && ! ctype_digit($token)) {
                $allowed = $len >= 7 ? 2 : 1;
                foreach ($positions as $word => $at) {
                    $word = (string) $word;
                    if ($word !== $token && abs(mb_strlen($word) - $len) <= $allowed && levenshtein($word, $token) <= $allowed) {
                        $found = array_merge($found, $at);
                    }
                }
            }

            return $found;
        };
        // Student IDs as read, and with the usual OCR mix-ups fixed inside number-like words (O->0, l/I->1, S->5, B->8).
        $digits = preg_replace_callback('/(?<![\p{L}\p{N}])[0-9OoIlSB]{6}(?![\p{L}\p{N}])/u',
            fn ($m) => strtr($m[0], ['O' => '0', 'o' => '0', 'I' => '1', 'l' => '1', 'S' => '5', 'B' => '8']), $text);
        $whole = function (array $parts) use ($where, $positions): bool {
            foreach ($where($parts[0]) as $i) {
                $ok = true;
                foreach (array_slice($parts, 1, null, true) as $k => $part) {
                    $hits = mb_strlen($part) >= 4 ? $where($part) : ($positions[$part] ?? []);
                    // A scan often glues the middle initial to the name before it ("JOAN T." read as "JOANT."):
                    // the glued word counts exactly (no spelling allowance), and may be the same word as the first name.
                    $glued = [];
                    if (mb_strlen($part) === 1 && isset($parts[$k - 1])) {
                        $glued = $positions[$parts[$k - 1].$part] ?? [];
                    }
                    if (mb_strlen($part) < 4 && isset($parts[$k + 1]) && mb_strlen($parts[$k + 1]) === 1) {
                        $glued = array_merge($glued, $positions[$part.$parts[$k + 1]] ?? []);
                    }
                    // A middle name kept in full here ("Larica") may be only its initial in the letter ("L.").
                    if ($k < count($parts) - 1 && mb_strlen($part) >= 2) {
                        $initial = mb_substr($part, 0, 1);
                        $glued = array_merge($glued, $positions[$initial] ?? [], $positions[$parts[$k - 1].$initial] ?? []);
                    }
                    $inWindow = fn ($j) => $j >= $i - 3 && $j <= $i + count($parts) + 3;
                    if (! array_filter($hits, fn ($j) => $j !== $i && $inWindow($j)) && ! array_filter($glued, $inWindow)) {
                        $ok = false;
                        break;
                    }
                }
                if ($ok) {
                    return true;
                }
            }

            return false;
        };
        $named = function (string $name, string $number) use ($text, $digits, $whole): bool {
            $number = trim($number);
            // The number as stored, and its digits alone ("T-146140" is written 146140 in a letter).
            $plain = preg_replace('/\D/', '', $number);
            foreach (array_unique(array_filter([$number, strlen($plain) >= 6 ? $plain : ''])) as $candidate) {
                if (preg_match('/(?<!\p{N})'.preg_quote($candidate, '/').'(?!\p{N})/u', $text.' '.$digits)) {
                    return true;
                }
            }
            $parts = self::words($name);
            if (count($parts) < 2) {
                return false;
            }

            // Every part of the name must be there, the middle initial too, so "Rico Paul C. Specimen" is not
            // ticked for "SPECIMEN, RICO PAUL G." (a different person).
            return $whole($parts);
        };

        // Every student of the program in the terms this window offers (same test-data rule as the term list).
        $termIds = AcademicTerm::query()->where('is_synthetic', $test)->whereNull('archived_at')->pluck('id');
        $found = StudentEnrollment::query()
            ->where('student_enrollments.is_synthetic', $test)
            ->where('student_enrollments.status', 'enrolled')
            ->whereHas('programTerm', fn ($q) => $q->where('program_id', (int) $data['program_id'])->whereIn('academic_term_id', $termIds))
            ->with(['student.user' => fn ($q) => $q->withTrashed(), 'programTerm.academicTerm'])->get()
            ->filter(fn (StudentEnrollment $e) => $named((string) $e->student->user?->name, (string) $e->student->student_number))
            ->map(fn (StudentEnrollment $e) => ['id' => $e->id, 'name' => $e->student->user?->name ?? 'Archived student account',
                'student_number' => $e->student->student_number, 'term_id' => $e->programTerm->academic_term_id,
                'term_label' => AcademicCalendar::label($e->programTerm->academicTerm, true)])->values();

        $listed = Endorsements::candidates($record->id, (int) $data['program_id'], (int) $data['academic_term_id'], $test, $withTest)->pluck('id');
        $inList = $found->pluck('id')->intersect($listed)->values()->all();
        // The term most of the named students are in, when none of them is in the chosen term.
        $suggested = null;
        if (! $inList && $found->isNotEmpty()) {
            $suggested = (int) $found->countBy('term_id')->sortDesc()->keys()->first();
            $suggested = $suggested === (int) $data['academic_term_id'] ? null : $suggested;
        }
        // Student IDs written in the letter that belong to no student here.
        preg_match_all('/(?<!\p{N})(\d{6})(?!\p{N})/u', $text, $ids);
        $known = $found->pluck('student_number')->map(fn ($n) => preg_replace('/\D/', '', (string) $n))->all();
        $unknown = array_values(array_diff(array_unique($ids[1]), $known));
        // The company the letter is addressed to, when it is another of the coordinator's companies.
        $flat = ' '.implode(' ', $words).' ';
        $addressed = HostAccess::query($request->user())->whereNull('archived_at')->get(['id', 'name'])
            ->filter(fn ($h) => count(self::words($h->name)) >= 2 && str_contains($flat, ' '.implode(' ', self::words($h->name)).' '))
            ->sortByDesc(fn ($h) => strlen($h->name))->first();

        return response()->json([
            'text_found' => trim($text) !== '',
            'student_ids' => $inList,
            'found' => $found->all(),
            'suggested_term_id' => $suggested,
            'unknown_student_ids' => $unknown,
            'letter_host' => $addressed && $addressed->id !== $record->id ? ['id' => $addressed->id, 'name' => $addressed->name] : null,
        ]);
    }

    /** Lower-case words; a number stuck to a name ("1Kenneth") is split from it. */
    private static function words(string $text): array
    {
        // Accents do not matter: a scan often reads "OPEÑA" as "OPENA".
        static $plain = null;
        $plain ??= class_exists(\Transliterator::class) ? \Transliterator::create('NFD; [:Nonspacing Mark:] Remove; NFC') : false;
        if ($plain) {
            $text = (string) $plain->transliterate($text);
        }
        $text = preg_replace('/(?<=\p{N})(?=\p{L})|(?<=\p{L})(?=\p{N})/u', ' ', mb_strtolower($text));

        return preg_split('/\s+/u', trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $text)), -1, PREG_SPLIT_NO_EMPTY);
    }

    public function options(Request $request, int $host)
    {
        $record = $this->host($request, $host);
        $programs = Endorsements::coordinatorPrograms($request->user());
        // Companies are shared; the semesters and students offered are those of the viewer's environment only.
        $test = SyntheticData::testView($request);
        $withTest = false;
        $terms = AcademicTerm::query()->where('is_synthetic', $test)->whereNull('archived_at')
            ->orderByDesc('is_active')->orderByDesc('starts_on')->get(['id', 'name', 'academic_year', 'starts_on', 'ends_on', 'dates_approximate', 'is_active', 'is_synthetic'])
            ->map(fn (AcademicTerm $t) => [...$t->only(['id', 'name', 'is_active', 'is_synthetic']), 'label' => AcademicCalendar::label($t), 'label_with_dates' => AcademicCalendar::label($t, true)]);
        $program = (int) ($request->integer('program_id') ?: $programs->first());
        $term = (int) ($request->integer('academic_term_id') ?: ($terms->first()['id'] ?? 0));
        abort_unless($programs->contains($program), 403);

        return response()->json([
            'programs' => DB::table('programs')->whereIn('id', $programs)->orderByRaw(Program::DISPLAY_ORDER)->get(['id', 'code']),
            'terms' => $terms, 'program_id' => $program, 'academic_term_id' => $term,
            'host_name' => $record->name,
            // Who usually receives letters here: the company contact, its supervisors, names on earlier letters.
            'people' => collect([['name' => $record->contact_name, 'role' => 'Company contact']])
                ->concat($record->supervisors()->where('users.status', 'active')->where('users.is_synthetic', $test)->orderBy('users.name')->pluck('users.name')->map(fn ($n) => ['name' => $n, 'role' => 'Supervisor']))
                ->concat(Endorsement::where('host_establishment_id', $record->id)
                    ->whereIn('academic_term_id', AcademicTerm::query()->where('is_synthetic', $test)->select('id'))->latest('id')->limit(5)->pluck('received_by')->map(fn ($n) => ['name' => $n, 'role' => 'Earlier letter']))
                ->filter(fn ($p) => filled($p['name']))->unique(fn ($p) => mb_strtolower(trim($p['name'])))->values(),
            'students' => $term ? Endorsements::candidates($record->id, $program, $term, $test, $withTest) : [],
            'not_listed' => Endorsements::notListed($record->id, $program, $term, $test),
        ], headers: ['Cache-Control' => 'no-store']);
    }

    private function validated(Request $request, bool $creating): array
    {
        return $request->validate([
            'program_id' => [$creating ? 'required' : 'prohibited', 'integer'],
            'academic_term_id' => [$creating ? 'required' : 'prohibited', 'integer'],
            'file' => [$creating ? 'required' : 'nullable', 'file', 'mimes:pdf,jpg,jpeg,png,docx', 'max:10240'],
            'received_by' => ['required', 'string', 'max:255'],
            'received_on' => ['required', 'date_format:Y-m-d', 'before_or_equal:'.now(config('internmatch.timezone', 'Asia/Manila'))->toDateString()],
            'student_enrollment_ids' => ['required', 'array', 'min:1'],
            'student_enrollment_ids.*' => ['integer', 'distinct'],
        ], ['student_enrollment_ids.required' => 'Choose at least one student.', 'file.required' => 'Attach the received endorsement letter.']);
    }

    /** Only students the letter can cover (enrolled in this program and term, not placed at another company). */
    private function students(int $hostId, int $programId, int $termId, array $ids, bool $test = false, bool $withTest = false): array
    {
        $allowed = Endorsements::candidates($hostId, $programId, $termId, $test, $withTest)->pluck('id')->all();
        $invalid = array_diff($ids, $allowed);
        if ($invalid) {
            throw ValidationException::withMessages(['student_enrollment_ids' => 'Some selected students are not enrolled in this program and term, or are already placed at another company.']);
        }

        return array_values($ids);
    }

    private function storeFile(Request $request): Document
    {
        $file = $request->file('file');
        $path = $file->store('endorsements', 'local');
        abort_unless(is_string($path), 503, 'The file could not be stored. Please try again.');

        return Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path,
            'original_name' => mb_substr(basename($file->getClientOriginalName()), 0, 255), 'mime_type' => $file->getMimeType(),
            'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath())]);
    }

    public function store(Request $request, int $host)
    {
        $record = $this->host($request, $host);
        $data = $this->validated($request, true);
        abort_unless(Endorsements::coordinatorPrograms($request->user())->contains((int) $data['program_id']), 403);
        // Test students can sit in a real term (Batch 3), so a test company accepts any term; its students stay test only.
        abort_unless(AcademicTerm::query()->where('is_synthetic', SyntheticData::testView($request))
            ->whereKey($data['academic_term_id'])->exists(), 422, 'Choose a term.');
        $students = $this->students($record->id, (int) $data['program_id'], (int) $data['academic_term_id'], $data['student_enrollment_ids'], SyntheticData::testView($request));
        $letter = DB::transaction(function () use ($request, $record, $data, $students) {
            $letter = Endorsement::create(['host_establishment_id' => $record->id, 'program_id' => $data['program_id'], 'academic_term_id' => $data['academic_term_id'],
                'document_id' => $this->storeFile($request)->id, 'received_by' => $data['received_by'], 'received_on' => $data['received_on'], 'uploaded_by' => $request->user()->id]);
            $letter->students()->sync($students);
            Audit::record($request->user(), 'endorsement.uploaded', $letter, ['students' => count($students)], (int) $data['program_id']);

            return $letter;
        });

        // The letter counts for its students once the Dean approves it (sent automatically).
        DeanApprovals::sendLetter($request->user(), $letter);

        return response()->json(['data' => $this->present($letter->fresh()->load($this->load()))], 201);
    }

    public function update(Request $request, int $endorsement)
    {
        $letter = $this->managed($request, $endorsement);
        $data = $this->validated($request, false);
        $students = $this->students($letter->host_establishment_id, $letter->program_id, $letter->academic_term_id, $data['student_enrollment_ids'],
            SyntheticData::testView($request));
        $old = $letter->document;
        DB::transaction(function () use ($request, $letter, $data, $students) {
            $fields = ['received_by' => $data['received_by'], 'received_on' => $data['received_on']];
            if ($request->hasFile('file')) {
                $fields['document_id'] = $this->storeFile($request)->id;
            }
            $letter->update($fields);
            $letter->students()->sync($students);
            Audit::record($request->user(), 'endorsement.updated', $letter, ['students' => count($students), 'file_replaced' => $request->hasFile('file')], $letter->program_id);
        });
        if ($request->hasFile('file') && $old) {
            Storage::disk($old->disk)->delete($old->path);
            $old->delete();
        }

        // A letter the Dean returned (or has not approved yet) goes back to the Dean after it is corrected.
        if ($letter->fresh()->dean_status !== 'approved') {
            DeanApprovals::sendLetter($request->user(), $letter->fresh());
        }

        return response()->json(['data' => $this->present($letter->fresh()->load($this->load()))]);
    }

    public function destroy(Request $request, int $endorsement)
    {
        $letter = $this->managed($request, $endorsement);
        $document = $letter->document;
        DB::transaction(function () use ($request, $letter) {
            Audit::record($request->user(), 'endorsement.deleted', $letter, ['host_establishment_id' => $letter->host_establishment_id, 'students' => $letter->students()->count()], $letter->program_id);
            $letter->delete();
        });
        if ($document) {
            Storage::disk($document->disk)->delete($document->path);
            $document->delete();
        }

        return response()->noContent();
    }

    /** The file: coordinators and deans of the program, or a student the letter covers. Supervisors never. */
    public function file(Request $request, int $endorsement)
    {
        $user = $request->user();
        $letter = Endorsement::with('document')->findOrFail($endorsement);
        $allowed = $user->role === Role::Student
            ? $letter->students()->whereHas('student', fn ($q) => $q->where('user_id', $user->id))->exists()
            : Endorsements::visible($user)->whereKey($letter->id)->exists();
        abort_unless($allowed, 404);
        $document = $letter->document;
        abort_unless($document && Storage::disk($document->disk)->exists($document->path), 404);

        $headers = ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff'];
        // Previews like the other requirements: ?inline=1 shows a PDF or image, ?preview=text reads a Word file.
        if ($request->query('preview') === 'text') {
            abort_unless($document->mime_type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 422, 'A text preview is only available for Word files.');

            return response()->json(['paragraphs' => RequirementController::wordParagraphs(Storage::disk($document->disk)->path($document->path))], headers: $headers);
        }
        if ($request->boolean('inline') && in_array($document->mime_type, ['application/pdf', 'image/png', 'image/jpeg'], true)) {
            return Storage::disk($document->disk)->response($document->path, $document->original_name,
                $headers + ['Content-Type' => $document->mime_type, 'X-Frame-Options' => 'SAMEORIGIN'], 'inline');
        }

        return Storage::disk($document->disk)->download($document->path, $document->original_name, $headers);
    }

    /** Host supervisor: students endorsed to the hosts they are linked to. Names and terms only, no file. */
    public function endorsedStudents(Request $request)
    {
        abort_unless($request->user()->role === Role::Supervisor, 403);
        $letters = Endorsement::whereIn('host_establishment_id', $request->user()->hostEstablishments()->select('host_establishments.id'))
            ->with($this->load())->latest('received_on')->get();

        return response()->json(['data' => $letters->map(fn ($e) => collect($this->present($e))->except(['file_name', 'received_by'])->all())->values()],
            headers: ['Cache-Control' => 'no-store']);
    }
}
