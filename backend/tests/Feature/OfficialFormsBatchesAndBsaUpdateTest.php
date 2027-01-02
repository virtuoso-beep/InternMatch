<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Document;
use App\Models\Evaluation;
use App\Models\EvaluationRubric;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementType;
use App\Models\Student;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Support\AcademicCalendar;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Concerns\OfficialEvaluations;
use Tests\TestCase;

/**
 * The official UM evaluation forms, the completion rule, the dashboard Batch list, History by term, the inline
 * agreement preview, holidays, and the repeatable update of the synthetic BSA batch.
 */
class OfficialFormsBatchesAndBsaUpdateTest extends TestCase
{
    use LazilyRefreshDatabase;
    use OfficialEvaluations;

    /** @return array{0: Placement, 1: User, 2: User, 3: User} an active placement, its supervisor, student and coordinator */
    private function active(int $requiredHours = 8): array
    {
        $this->travelTo(now()->setDate(2026, 9, 19)->setTime(12, 0));
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['status' => 'active', 'supervisor_id' => $supervisor->id, 'starts_on' => '2026-09-01', 'ends_on' => '2026-09-30']);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $placement->studentEnrollment->programTerm->program->update(['required_ojt_hours' => $requiredHours]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($placement->studentEnrollment->programTerm->program_id);

        return [$placement, $supervisor, $placement->studentEnrollment->student->user, $coordinator];
    }

    public function test_the_two_official_forms_are_installed_as_printed(): void
    {
        $student = EvaluationRubric::with('criteria')->where('code', 'F-13050-010')->firstOrFail();
        $hte = EvaluationRubric::with('criteria')->where('code', 'F-13050-026')->firstOrFail();

        $this->assertSame(11, $student->criteria->count());
        $this->assertSame(22, $hte->criteria->count());
        $this->assertContains('II. Leadership: takes initiative, provides direction in a group', $student->criteria->pluck('name'));
        $this->assertContains('The Supervisor 1. conducts orientation with the student trainees', $hte->criteria->pluck('name'));
        // Section I carries the weight of its seven printed task lines, so the overall rating is the plain mean.
        $this->assertSame(7.0, (float) $student->criteria->first()->weight);
        $this->assertTrue($student->criteria->every(fn ($c) => (float) $c->max_score === 5.0));
    }

    public function test_the_intern_evaluates_the_company_and_its_supervisor_does_not_see_it(): void
    {
        [$placement, $supervisor, $student, $coordinator] = $this->active();
        $hte = EvaluationRubric::with('criteria')->where('code', 'F-13050-026')->firstOrFail();
        $scores = $hte->criteria->map(fn ($c) => ['criterion_id' => $c->id, 'score' => 4])->all();

        $this->actingAs($student)->getJson("/api/v1/placements/{$placement->id}/evaluations")->assertOk()
            ->assertJsonPath('can_evaluate_host', true)->assertJsonPath('hte_rubric.code', 'F-13050-026');
        // A student cannot fill in the supervisor's form.
        $this->postJson("/api/v1/placements/{$placement->id}/evaluations", ['period' => 'Final', 'status' => 'submitted', 'scores' => $scores])->assertForbidden();
        $this->postJson("/api/v1/placements/{$placement->id}/evaluations", ['form' => 'hte', 'status' => 'submitted', 'comments' => 'Clear instructions.', 'scores' => $scores])
            ->assertOk()->assertJsonPath('data.period', EvaluationRubric::HTE_PERIOD)->assertJsonPath('data.status', 'submitted');

        $this->actingAs($supervisor)->getJson("/api/v1/placements/{$placement->id}/evaluations")->assertOk()->assertJsonCount(0, 'data');
        $this->actingAs($coordinator)->getJson("/api/v1/placements/{$placement->id}/evaluations")->assertOk()->assertJsonCount(1, 'data');
        // The period name is kept for the HTE evaluation.
        $this->actingAs($supervisor)->postJson("/api/v1/placements/{$placement->id}/evaluations", ['period' => EvaluationRubric::HTE_PERIOD, 'status' => 'draft', 'scores' => [['criterion_id' => 1, 'score' => 1]]])->assertUnprocessable();
    }

    public function test_completed_needs_every_requirement_approved_and_both_evaluations(): void
    {
        [$placement, , , $coordinator] = $this->active();
        $type = RequirementType::factory()->create(['name' => 'Weekly Accomplishment Report', 'kind' => 'document', 'coordinator_provided' => false]);
        $requirement = ProgramTermRequirement::factory()->create(['program_term_id' => $placement->studentEnrollment->program_term_id, 'requirement_type_id' => $type->id,
            'is_required' => true, 'required_before_deployment' => false]);
        TimeLog::factory()->create(['placement_id' => $placement->id, 'work_date' => '2026-09-18', 'time_in' => '2026-09-18 00:00:00', 'time_out' => '2026-09-18 09:00:00',
            'status' => 'verified', 'verified_by' => $placement->supervisor_id, 'verified_at' => now(), 'credited_minutes' => 480]);
        $this->actingAs($coordinator)->postJson("/api/v1/placements/{$placement->id}/certify-hours")->assertOk();

        $this->postJson("/api/v1/placements/{$placement->id}/end")->assertUnprocessable()
            ->assertJsonPath('message', 'The internship cannot be marked Completed until these requirements are approved: Weekly Accomplishment Report.');
        DB::table('requirement_submissions')->insert(['student_enrollment_id' => $placement->student_enrollment_id, 'program_term_requirement_id' => $requirement->id,
            'program_term_id' => $placement->studentEnrollment->program_term_id, 'document_id' => Document::factory()->create()->id, 'revision' => 1, 'status' => 'approved',
            'submitted_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
        $this->postJson("/api/v1/placements/{$placement->id}/end")->assertUnprocessable()
            ->assertJsonPath('message', "The internship cannot be marked Completed until the supervisor's evaluation and the intern's HTE Evaluation (F-13050-026) are submitted.");

        // With the official form as the program's rubric, the message names it.
        $placement->studentEnrollment->programTerm->program->update(['evaluation_rubric_id' => EvaluationRubric::where('code', 'F-13050-010')->value('id')]);
        $this->postJson("/api/v1/placements/{$placement->id}/end")->assertUnprocessable()
            ->assertJsonPath('message', "The internship cannot be marked Completed until the supervisor's Individual Practicum Evaluation (F-13050-010) and the intern's HTE Evaluation (F-13050-026) are submitted.");
        $placement->studentEnrollment->programTerm->program->update(['evaluation_rubric_id' => null]);

        $this->submitOfficialEvaluations($placement);
        $this->postJson("/api/v1/placements/{$placement->id}/end")->assertOk()->assertJsonPath('data.status', 'completed');
    }

    public function test_no_time_can_be_logged_on_a_holiday(): void
    {
        [$placement, , $student] = $this->active();
        config(['internmatch.holidays' => ['2026-09-18']]);

        $this->actingAs($student)->postJson("/api/v1/placements/{$placement->id}/time-logs", ['time_in' => '2026-09-18T08:00:00+08:00', 'time_out' => '2026-09-18T17:00:00+08:00', 'break_minutes' => 60])
            ->assertUnprocessable()->assertJsonPath('errors.time_in.0', '2026-09-18 is a holiday. Holidays are not internship days, so no time can be logged on them.');
        $this->postJson("/api/v1/placements/{$placement->id}/time-logs", ['time_in' => '2026-09-17T08:00:00+08:00', 'time_out' => '2026-09-17T17:00:00+08:00', 'break_minutes' => 60])->assertCreated();
    }

    public function test_dashboard_batches_open_on_the_current_term_of_each_environment(): void
    {
        $this->travelTo(now()->setDate(2026, 11, 28)->setTime(9, 0));
        $current = AcademicTerm::factory()->create(['academic_year' => '2026-2027', 'name' => 'First Semester', 'starts_on' => '2026-08-10', 'ends_on' => '2026-12-19']);
        $test = AcademicTerm::factory()->create(['academic_year' => '2026-2027', 'name' => 'BSA test semester 2026', 'starts_on' => '2026-11-27', 'ends_on' => '2027-03-27', 'is_synthetic' => true]);
        $past = AcademicTerm::factory()->create(['academic_year' => '2025-2026', 'name' => 'AY 2025–2026 First Semester', 'starts_on' => '2025-08-19', 'ends_on' => '2025-12-18', 'is_active' => false, 'is_synthetic' => true]);
        $next = AcademicTerm::factory()->create(['academic_year' => '2026-2027', 'name' => 'Second Semester', 'starts_on' => '2027-01-11', 'ends_on' => '2027-05-14']);
        $this->actingAs(User::factory()->withRole(Role::Coordinator)->create());

        // Switch off: real semesters only, opening on the current real one.
        $real = $this->getJson('/api/v1/batches')->assertOk()->assertJsonPath('current_id', $current->id)
            ->assertJsonPath('data.0.id', $next->id)->assertJsonCount(2, 'data')->json('data');
        // Switch on: test semesters only (never the real ones), opening on the current test one.
        $tests = $this->getJson('/api/v1/batches?include_synthetic=1')->assertOk()->assertJsonPath('current_id', $test->id)->json('data');
        $this->assertEqualsCanonicalizing([$test->id, $past->id], array_column($tests, 'id'));
        $this->assertSame('AY 2025–2026 · 1st Semester · Aug – Dec 18, 2025', collect($tests)->firstWhere('id', $past->id)['label_with_dates']);
        $this->assertSame('AY 2026–2027 · 2nd Semester', collect($real)->firstWhere('id', $next->id)['label']);
        $this->assertSame([$past->id], array_column($this->getJson('/api/v1/batches?closed=1&include_synthetic=1')->json('data'), 'id'));
        $this->assertSame('AY 2025–2026 · 1st Semester · Nov 2025 – Mar 27, 2026', AcademicCalendar::label(new AcademicTerm(['academic_year' => '2025-2026', 'name' => 'First semester', 'starts_on' => '2025-11-27', 'ends_on' => '2026-03-27']), true));
        // Plain names: a bracket tag in the stored name is not shown; an unknown name is shown as it is.
        $this->assertSame('AY 2025–2026 · 1st Semester', AcademicCalendar::label(new AcademicTerm(['academic_year' => '2025-2026', 'name' => 'First Semester (Real history)'])));
        $this->assertSame('AY 2025–2026 · Bridging (A)', AcademicCalendar::label(new AcademicTerm(['academic_year' => '2025-2026', 'name' => 'Bridging (A)'])));
    }

    public function test_dashboard_figures_follow_the_chosen_batch(): void
    {
        $now = StudentEnrollment::factory()->create();
        $old = StudentEnrollment::factory()->create();
        AcademicTerm::whereKey($old->programTerm->academic_term_id)->update(['is_active' => false]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach([$now->programTerm->program_id, $old->programTerm->program_id]);
        $this->actingAs($coordinator);
        $count = fn (string $query) => collect($this->getJson('/api/v1/dashboard'.$query)->assertOk()->json('stats'))->firstWhere('label', 'Enrollment records')['value'];

        $this->assertSame(1, $count('?academic_term_id='.$now->programTerm->academic_term_id));
        $this->assertSame(1, $count('?academic_term_id='.$old->programTerm->academic_term_id));
        // Each batch says how many students it has. The old batch becomes a test semester with a test student:
        // it is listed only with the switch on, the real one only with it off.
        StudentEnrollment::whereKey($old->id)->update(['is_synthetic' => true]);
        AcademicTerm::whereKey($old->programTerm->academic_term_id)->update(['is_synthetic' => true]);
        ProgramTerm::whereKey($old->program_term_id)->update(['is_synthetic' => true]);
        $real = collect($this->getJson('/api/v1/batches')->assertOk()->json('data'))->keyBy('id');
        $tests = collect($this->getJson('/api/v1/batches?include_synthetic=1')->assertOk()->json('data'))->keyBy('id');
        $this->assertSame([1, 0], [$real[$now->programTerm->academic_term_id]['students'], $real[$now->programTerm->academic_term_id]['test_students']]);
        $this->assertSame([0, 1], [$tests[$old->programTerm->academic_term_id]['students'], $tests[$old->programTerm->academic_term_id]['test_students']]);
        $this->assertFalse($tests->has($now->programTerm->academic_term_id));
        $this->assertFalse($real->has($old->programTerm->academic_term_id));
        $analytics = $this->getJson('/api/v1/program-analytics?include_synthetic=1&academic_term_id='.$old->programTerm->academic_term_id)->assertOk()->json('programs');
        $this->assertSame(1, collect($analytics)->sum('enrollments'));
    }

    public function test_history_can_be_narrowed_to_one_past_term(): void
    {
        $first = StudentEnrollment::factory()->create();
        $second = StudentEnrollment::factory()->create();
        AcademicTerm::whereIn('id', [$first->programTerm->academic_term_id, $second->programTerm->academic_term_id])->update(['is_active' => false]);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach([$first->programTerm->program_id, $second->programTerm->program_id]);
        $this->actingAs($coordinator);

        $this->assertCount(2, $this->getJson('/api/v1/enrollments?period=history')->assertOk()->json('data'));
        $this->assertSame([$first->id], collect($this->getJson('/api/v1/enrollments?period=history&history_term_id='.$first->programTerm->academic_term_id)->json('data'))->pluck('id')->all());
    }

    public function test_an_agreement_pdf_opens_inline_and_expiring_starts_at_sixty_days(): void
    {
        Storage::fake('local');
        Storage::disk('local')->put('moas/sample.pdf', '%PDF-1.4 sample');
        $document = Document::factory()->create(['disk' => 'local', 'path' => 'moas/sample.pdf', 'original_name' => 'sample.pdf', 'mime_type' => 'application/pdf']);
        $moa = Moa::factory()->create(['document_id' => $document->id]);
        $this->actingAs(User::factory()->withRole(Role::Admin)->create());

        $inline = $this->get("/api/v1/moas/{$moa->id}/document?inline=1")->assertOk();
        $this->assertStringStartsWith('inline', (string) $inline->headers->get('content-disposition'));
        $this->assertSame('SAMEORIGIN', $inline->headers->get('x-frame-options'));
        $this->assertStringStartsWith('attachment', (string) $this->get("/api/v1/moas/{$moa->id}/document")->assertOk()->headers->get('content-disposition'));
        $this->assertSame(60, Moa::EXPIRING_DAYS);
    }

    public function test_an_endorsement_letter_previews_like_the_other_requirements(): void
    {
        Storage::fake('local');
        $enrollment = StudentEnrollment::factory()->create();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);
        $letter = function (string $name, string $mime, string $bytes) use ($enrollment, $coordinator) {
            Storage::disk('local')->put('endorsements/'.$name, $bytes);
            $document = Document::factory()->create(['disk' => 'local', 'path' => 'endorsements/'.$name, 'original_name' => $name, 'mime_type' => $mime]);
            $id = DB::table('endorsements')->insertGetId(['host_establishment_id' => HostEstablishment::factory()->create()->id, 'program_id' => $enrollment->programTerm->program_id,
                'academic_term_id' => $enrollment->programTerm->academic_term_id, 'document_id' => $document->id, 'received_by' => 'Company contact',
                'received_on' => '2026-08-19', 'uploaded_by' => $coordinator->id, 'created_at' => now(), 'updated_at' => now()]);
            DB::table('endorsement_student')->insert(['endorsement_id' => $id, 'student_enrollment_id' => $enrollment->id]);

            return $id;
        };
        $pdf = $letter('letter.pdf', 'application/pdf', '%PDF-1.4 letter');
        $zip = tempnam(sys_get_temp_dir(), 'docx');
        $archive = new \ZipArchive;
        $archive->open($zip, \ZipArchive::OVERWRITE);
        $archive->addFromString('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Dear Sir or Madam,</w:t></w:r></w:p></w:body></w:document>');
        $archive->close();
        $word = $letter('letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', file_get_contents($zip));
        @unlink($zip);
        $this->actingAs($coordinator);

        $this->assertStringStartsWith('inline', (string) $this->get("/api/v1/endorsements/{$pdf}/file?inline=1")->assertOk()->headers->get('content-disposition'));
        $this->getJson("/api/v1/endorsements/{$word}/file?preview=text")->assertOk()->assertJsonPath('paragraphs.0', 'Dear Sir or Madam,');
        $this->assertStringStartsWith('attachment', (string) $this->get("/api/v1/endorsements/{$word}/file?inline=1")->assertOk()->headers->get('content-disposition'));
        // The student sees the letter covering them, with its type, so the page can preview it.
        $this->actingAs($enrollment->student->user)->getJson("/api/v1/enrollments/{$enrollment->id}/requirements")->assertOk()
            ->assertJsonPath('endorsement.file_mime', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }

    public function test_the_bsa_batch_update_changes_only_test_records_and_can_run_again(): void
    {
        Storage::fake('local');
        $this->travelTo(now()->setDate(2026, 11, 28)->setTime(9, 0));
        $approver = User::factory()->withRole(Role::Coordinator)->create(['email' => 'approver@example.test']);
        $program = Program::factory()->create(['code' => 'BSA', 'required_ojt_hours' => 400]);
        $term = AcademicTerm::factory()->create(['code' => 'SYN-BSA-2025-1', 'academic_year' => '2025-2026', 'starts_on' => '2025-08-01', 'ends_on' => '2025-12-31', 'is_active' => false, 'is_synthetic' => true]);
        $programTerm = ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => $term->id, 'is_synthetic' => true]);
        $user = User::factory()->withRole(Role::Student)->create(['email' => 'keep.this@students.example.test', 'is_synthetic' => true]);
        $student = Student::factory()->create(['user_id' => $user->id, 'student_number' => '150001', 'is_synthetic' => true]);
        $enrollment = StudentEnrollment::factory()->create(['student_id' => $student->id, 'program_term_id' => $programTerm->id, 'year_level' => 4, 'is_synthetic' => true]);
        $host = HostEstablishment::factory()->create(['code' => 'HTE-101', 'name' => 'PACHECO BOOKKEEPING SERVICES', 'is_synthetic' => true]);
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $opportunity = Opportunity::factory()->create(['host_establishment_id' => $host->id, 'academic_term_id' => $term->id]);
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'opportunity_id' => $opportunity->id, 'host_establishment_id' => $host->id, 'supervisor_id' => $supervisor->id,
            'status' => 'completed', 'completed_at' => '2025-12-18 08:00:00', 'starts_on' => '2025-08-19', 'ends_on' => '2025-12-18', 'is_synthetic' => true]);
        // Thursday 21 Aug 2025 is a holiday; the rest of that week already has records.
        foreach (['2025-08-19', '2025-08-20', '2025-08-21', '2025-08-22'] as $day) {
            TimeLog::factory()->create(['placement_id' => $placement->id, 'work_date' => $day, 'time_in' => $day.' 00:00:00', 'time_out' => $day.' 05:00:00', 'break_minutes' => 0,
                'status' => 'verified', 'verified_by' => $supervisor->id, 'verified_at' => $day.' 05:00:00', 'credited_minutes' => 300, 'hours' => 5, 'is_synthetic' => true]);
        }
        DB::table('attendance_absences')->insert(['placement_id' => $placement->id, 'absent_on' => '2025-12-08', 'is_synthetic' => true, 'created_at' => now(), 'updated_at' => now()]);
        $type = RequirementType::factory()->create(['code' => 'dae-req-001-resume', 'name' => 'Resume', 'kind' => 'document', 'coordinator_provided' => false]);
        ProgramTermRequirement::factory()->create(['program_term_id' => $programTerm->id, 'requirement_type_id' => $type->id, 'is_required' => true, 'required_before_deployment' => true]);
        $sheets = ['students' => [
            ['student_id', 'full_name', 'email', 'contact_number', 'year_level', 'home_address', 'latitude', 'longitude', 'requirements_status'],
            ['150001', $user->name, 'different@example.test', '09171234567', '4', 'Tagum City', '7.45', '125.80', 'Complete'],
            ['999999', 'Not In Database', 'x@example.test', '', '4', '', '0', '0', 'Complete'],
        ], 'placements' => [
            ['placement_id', 'student_id', 'hte_id', 'start_date', 'end_date', 'required_hours', 'completed_hours', 'placement_status'],
            ['PL-101', '150001', 'HTE-101', '45888', '2025-12-18', '400', '400', 'Completed'],
        ], 'htes' => [['hte_id', 'establishment_name', 'complete_address', 'contact_person', 'contact_number'], ['HTE-101', 'PACHECO BOOKKEEPING SERVICES', $host->address, $host->contact_name, (string) $host->contact_number]],
            'evaluations' => [['evaluation_id', 'placement_id', 'student_id', 'score_1', 'score_2', 'score_3', 'comments', 'evaluation_date'], ['EVAL-101', 'PL-101', '150001', '5', '4', '3', 'Excellent work.', '2025-12-18']]];
        // The old 3-section evaluation from the Excel import.
        $evaluation = Evaluation::factory()->create(['placement_id' => $placement->id, 'evaluator_id' => $supervisor->id, 'period' => 'final', 'status' => 'submitted',
            'submitted_at' => now(), 'source_id' => 'EVAL-101', 'is_synthetic' => true]);
        $file = tempnam(sys_get_temp_dir(), 'bsa');
        file_put_contents($file, json_encode($sheets));

        // A dry run changes nothing.
        $this->artisan('internmatch:update-bsa-batch', ['--sheets' => $file, '--approver' => 'approver@example.test'])->assertSuccessful();
        $this->assertSame('2025-08-01', $term->fresh()->starts_on->toDateString());

        $this->artisan('internmatch:update-bsa-batch', ['--sheets' => $file, '--approver' => 'approver@example.test', '--apply' => true])->assertSuccessful();
        $this->assertSame(['2025-08-19', '2025-12-18'], [$term->fresh()->starts_on->toDateString(), $term->fresh()->ends_on->toDateString()]);
        $this->assertSame('keep.this@students.example.test', $user->fresh()->email);
        $this->assertDatabaseMissing('users', ['email' => 'x@example.test']);
        $fresh = $placement->fresh();
        $this->assertSame([24000, $approver->id], [(int) $fresh->certified_minutes, (int) $fresh->hours_certified_by]);
        // The holiday's 300 minutes moved to the other days of that week; nothing above 8 hours a day.
        $this->assertSame(0, TimeLog::where('placement_id', $placement->id)->where('work_date', '2025-08-21')->count());
        $this->assertSame(1200, (int) TimeLog::where('placement_id', $placement->id)->sum('credited_minutes'));
        $this->assertLessThanOrEqual(480, (int) TimeLog::where('placement_id', $placement->id)->max('credited_minutes'));
        $this->assertSame(0, DB::table('attendance_absences')->where('placement_id', $placement->id)->count());
        // The resume is a synthetic placeholder PDF, approved by the approver on the first day of the semester.
        $submission = DB::table('requirement_submissions')->where('student_enrollment_id', $enrollment->id)->first();
        $this->assertSame('approved', $submission->status);
        $this->assertSame(1, (int) DB::table('documents')->where('id', $submission->document_id)->value('is_synthetic'));
        $this->assertStringStartsWith('%PDF-1.4', Storage::disk('local')->get(DB::table('documents')->where('id', $submission->document_id)->value('path')));
        $this->assertDatabaseHas('requirement_reviews', ['requirement_submission_id' => $submission->id, 'reviewed_by' => $approver->id, 'decision' => 'approved', 'is_synthetic' => true, 'reviewed_at' => '2025-08-19 00:00:00']);
        $this->assertSame(1, DB::table('endorsement_student')->where('student_enrollment_id', $enrollment->id)->count());

        // The evaluation is now the official F-13050-010: each item carries its section's rating.
        $fresh = $evaluation->fresh();
        $this->assertSame('F-13050-010', EvaluationRubric::whereKey($fresh->evaluation_rubric_id)->value('code'));
        $scores = DB::table('evaluation_scores as s')->join('evaluation_criteria as c', 'c.id', '=', 's.evaluation_criterion_id')->where('s.evaluation_id', $evaluation->id)->pluck('s.score', 'c.name');
        $this->assertCount(11, $scores);
        $this->assertSame([5.0, 4.0, 3.0], [(float) $scores->first(fn ($v, $k) => str_starts_with($k, 'I. ')), (float) $scores->first(fn ($v, $k) => str_starts_with($k, 'II. ')), (float) $scores->first(fn ($v, $k) => str_starts_with($k, 'III. '))]);
        $this->assertSame('2025-12-18 09:00:00', $fresh->submitted_at->utc()->format('Y-m-d H:i:s'));

        // --only runs just the chosen steps: a document returned in the app since stays returned.
        DB::table('requirement_submissions')->where('id', $submission->id)->update(['status' => 'rejected']);
        $this->artisan('internmatch:update-bsa-batch', ['--sheets' => $file, '--approver' => 'approver@example.test', '--only' => 'holidays,evaluations', '--apply' => true])->assertSuccessful();
        $this->assertSame('rejected', DB::table('requirement_submissions')->where('id', $submission->id)->value('status'));
        DB::table('requirement_submissions')->where('id', $submission->id)->update(['status' => 'approved']);

        // Running it again changes nothing.
        $counts = [DB::table('documents')->count(), DB::table('requirement_reviews')->count(), DB::table('endorsements')->count(), TimeLog::count()];
        $this->artisan('internmatch:update-bsa-batch', ['--sheets' => $file, '--approver' => 'approver@example.test', '--apply' => true])->assertSuccessful();
        $this->assertSame($counts, [DB::table('documents')->count(), DB::table('requirement_reviews')->count(), DB::table('endorsements')->count(), TimeLog::count()]);
        @unlink($file);
    }
}
