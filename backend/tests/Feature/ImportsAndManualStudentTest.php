<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\Program;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\CoordinatorWorkbook;
use App\Services\StudentAccountImport;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

class ImportsAndManualStudentTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function coordinator(): array
    {
        $program = Program::factory()->create(['code' => 'BSA', 'name' => 'BS Accountancy', 'required_ojt_hours' => 400]);
        $term = AcademicTerm::factory()->create(['academic_year' => '2026-2027', 'name' => 'First Semester', 'starts_on' => '2026-08-01', 'ends_on' => '2026-12-18']);
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($program);
        $this->actingAs($actor);

        return [$actor, $program, $term];
    }

    private function student(array $changes = []): array
    {
        return array_replace(['student_id' => '150123', 'first_name' => 'Ana', 'middle_name' => null, 'last_name' => 'Cruz', 'email' => 'ana.cruz@example.com', 'year_level' => 4, 'student_address' => 'Tagum City'], $changes);
    }

    public function test_coordinator_adds_a_student_by_hand_and_the_same_checks_apply(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        $body = $this->student() + ['program_id' => $program->id, 'academic_term_id' => $term->id];

        $this->postJson('/api/v1/students/manual', $body)->assertCreated()->assertJsonPath('status', 'successful');
        $enrollment = StudentEnrollment::sole();
        $this->assertSame('150123', $enrollment->student->student_number);
        $this->assertSame($term->id, $enrollment->programTerm->academic_term_id);
        $this->assertDatabaseHas('audit_logs', ['action' => 'student.added_by_hand']);

        // The same student in the same term again is refused, and a bad Student ID is explained.
        $this->postJson('/api/v1/students/manual', $body)->assertUnprocessable()->assertJsonValidationErrors('student_id');
        $this->postJson('/api/v1/students/manual', ['student_id' => '12AB'] + $body)->assertUnprocessable()->assertJsonValidationErrors('student_id');
        $this->assertSame(1, StudentEnrollment::count());
    }

    public function test_what_is_added_with_the_test_data_switch_on_is_test_data(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        // A test student goes into a test semester; the real semester refuses it.
        $testTerm = AcademicTerm::factory()->create(['is_synthetic' => true]);
        $this->postJson('/api/v1/students/manual?include_synthetic=1', $this->student() + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertStatus(422);
        $this->postJson('/api/v1/students/manual?include_synthetic=1', $this->student() + ['program_id' => $program->id, 'academic_term_id' => $testTerm->id])->assertCreated();
        $this->postJson('/api/v1/students/manual', $this->student(['student_id' => '150124', 'email' => 'real@example.test']) + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertCreated();
        $test = StudentEnrollment::whereHas('student', fn ($q) => $q->where('student_number', '150123'))->sole();
        $real = StudentEnrollment::whereHas('student', fn ($q) => $q->where('student_number', '150124'))->sole();
        $this->assertTrue((bool) $test->is_synthetic);
        $this->assertTrue((bool) $test->student->is_synthetic);
        $this->assertTrue((bool) $test->student->user->is_synthetic);
        $this->assertFalse((bool) $real->is_synthetic);
        $this->assertFalse((bool) $real->student->user->is_synthetic);
    }

    public function test_only_coordinators_and_admins_can_add_students_by_hand(): void
    {
        [, $program, $term] = $this->coordinator();
        $this->actingAs(User::factory()->withRole(Role::Supervisor)->create())
            ->postJson('/api/v1/students/manual', $this->student() + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertForbidden();
        $this->assertSame(0, StudentEnrollment::count());
    }

    public function test_every_import_type_has_a_template_with_its_headers(): void
    {
        $this->coordinator();
        foreach (['student' => 'Student ID', 'host' => 'HTE ID', 'opportunity' => null, 'agreement' => null] as $module => $first) {
            $content = $this->get("/api/v1/coordinator-imports/template/$module")->assertOk()->streamedContent();
            $path = tempnam(sys_get_temp_dir(), 'tpl');
            try {
                file_put_contents($path, $content);
                $book = IOFactory::load($path);
                $this->assertGreaterThanOrEqual(2, $book->getSheetCount(), "$module template has a How to fill sheet");
                $header = $book->getSheet(0)->rangeToArray('A1:A1')[0][0];
                $this->assertNotEmpty($header);
                if ($first) {
                    $this->assertSame($first, $header);
                }
            } finally {
                @unlink($path);
            }
        }
        $this->get('/api/v1/coordinator-imports/template/unknown')->assertNotFound();
    }

    public function test_import_history_is_listed_per_import_type(): void
    {
        [$actor] = $this->coordinator();
        foreach (['student', 'student', 'host'] as $module) {
            DB::table('excel_imports')->insert(['id' => (string) Str::uuid(), 'user_id' => $actor->id, 'module' => $module, 'filename' => "$module.xlsx", 'workbook' => '[]', 'created_at' => now(), 'updated_at' => now()]);
        }
        $this->getJson('/api/v1/coordinator-imports/history')->assertOk()->assertJsonPath('total', 2)->assertJsonPath('data.0.summary.rows', 0);
        $this->getJson('/api/v1/coordinator-imports/history?module=host')->assertOk()->assertJsonPath('total', 1);
        $this->getJson('/api/v1/coordinator-imports/history?module=nonsense')->assertStatus(422);
    }

    public function test_program_and_term_are_recognised_however_they_are_written(): void
    {
        [, $program, $term] = $this->coordinator();
        foreach (['BSA', 'bs accountancy', 'Bachelor of Science in Accountancy'] as $written) {
            $this->assertTrue(StudentAccountImport::programMatches($written, $program), $written);
        }
        $this->assertFalse(StudentAccountImport::programMatches('BSIT', $program));
        foreach (['AY 2026-2027 1st Semester', 'First Semester 2026–2027', 'AY 2026–2027 · 1st Semester (Aug – Dec 18, 2026)', 'AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026', $term->code, '1st sem'] as $written) {
            $this->assertTrue(StudentAccountImport::termMatches($written, $term), $written);
        }
        foreach (['AY 2025-2026 1st Semester', 'AY 2026-2027 2nd Semester', 'Summer 2027'] as $written) {
            $this->assertFalse(StudentAccountImport::termMatches($written, $term), $written);
        }
    }

    public function test_student_name_column_beside_middle_and_last_name_is_the_first_name(): void
    {
        [$actor, $program, $term] = $this->coordinator();
        // The coordinator's own layout: Student ID | Student Name | Middle Name | Last Name.
        $mapping = CoordinatorWorkbook::detect(['Student ID', 'Student Name', 'Middle Name', 'Last Name', 'Email']);
        $this->assertSame(1, $mapping['first_name']);
        $this->assertArrayNotHasKey('name', $mapping);

        // Rows already read with the name in "name" (an earlier upload) are understood too, also a full name.
        $base = ['kind' => 'student', 'year_level' => '4'];
        $checked = StudentAccountImport::inspect($actor, ['program_id' => $program->id, 'academic_term_id' => $term->id, 'rows' => [
            $base + ['student_id' => '145214', 'name' => 'Patricia Mae', 'middle_name' => 'Larica', 'last_name' => 'Abrenica', 'email' => 'p@example.test'],
            $base + ['student_id' => '147665', 'name' => 'Andrea Mae Pero Baguio', 'middle_name' => 'Pero', 'last_name' => 'Baguio', 'email' => 'a@example.test'],
            $base + ['student_id' => '145161', 'first_name' => '', 'middle_name' => 'Albanes', 'last_name' => 'Belleza', 'email' => 'q@example.test'],
        ]])['rows'];
        $this->assertSame([], $checked[0]['errors']);
        $this->assertSame('Patricia Mae', $checked[0]['row']['first_name']);
        $this->assertSame('Patricia Mae Larica Abrenica', $checked[0]['row']['name']);
        $this->assertSame([], $checked[1]['errors']);
        $this->assertSame('Andrea Mae', $checked[1]['row']['first_name']);
        $this->assertContains('First Name is missing.', $checked[2]['errors']);
    }

    public function test_a_new_host_gets_the_next_reference_code_and_needs_no_coordinates(): void
    {
        [, $program, $term] = $this->coordinator();
        HostEstablishment::factory()->create(['code' => 'HTE-120']);
        HostEstablishment::factory()->create(['code' => 'DAE-HTE-010']);
        HostEstablishment::factory()->create(['code' => 'HTE-672819']); // not a running number
        $this->getJson('/api/v1/hosts/next-code')->assertOk()->assertJsonPath('code', 'HTE-121');
        $this->postJson('/api/v1/hosts', ['code' => '', 'name' => 'New Firm', 'address' => 'Tagum City', 'city' => 'Tagum City',
            'capacities' => [['program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => 2]]])->assertCreated();
        $this->assertDatabaseHas('host_establishments', ['name' => 'New Firm', 'code' => 'HTE-121', 'latitude' => null, 'longitude' => null]);
        $this->getJson('/api/v1/hosts/next-code')->assertOk()->assertJsonPath('code', 'HTE-122');
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->getJson('/api/v1/hosts/next-code')->assertForbidden();
    }

    private function importStudents(User $actor, Program $program, AcademicTerm $term, array $rows): string
    {
        $id = (string) Str::uuid();
        DB::table('excel_imports')->insert(['id' => $id, 'user_id' => $actor->id, 'module' => 'student', 'filename' => 'students.xlsx', 'workbook' => '[]', 'created_at' => now(), 'updated_at' => now()]);
        $revision = $this->postJson("/api/v1/coordinator-imports/$id/preview", ['program_id' => $program->id, 'academic_term_id' => $term->id, 'rows' => $rows])->assertOk()->json('revision');
        $this->postJson("/api/v1/coordinator-imports/$id/confirm", ['revision' => $revision])->assertOk()->assertJsonPath('failed', 0);

        return $id;
    }

    public function test_an_import_made_by_mistake_can_be_undone_without_touching_used_records(): void
    {
        [$actor, $program, $term] = $this->coordinator();
        Notification::fake();
        $row = fn (string $id, string $first) => ['kind' => 'student', 'student_id' => $id, 'first_name' => $first, 'last_name' => 'Tester', 'year_level' => '4', 'email' => strtolower($first).'@example.test'];
        $before = User::count();

        // Wrong file: undo removes the 2 enrollments, student records and accounts it added.
        $wrong = $this->importStudents($actor, $program, $term, [$row('900001', 'Ana'), $row('900002', 'Ben')]);
        $this->getJson('/api/v1/coordinator-imports/history')->assertOk()->assertJsonPath('data.0.can_undo', true);
        $this->postJson("/api/v1/coordinator-imports/$wrong/undo")->assertOk()
            ->assertJsonPath('removed.enrollment', 2)->assertJsonPath('removed.account', 2)->assertJsonPath('kept', []);
        $this->assertSame(0, StudentEnrollment::count());
        $this->assertDatabaseMissing('students', ['student_number' => '900001']);
        $this->assertSame($before, User::count()); // accounts archived, not erased
        $this->assertSoftDeleted('users', ['email' => 'ana@example.test']);
        $this->getJson('/api/v1/coordinator-imports/history')->assertJsonPath('data.0.can_undo', false)->assertJsonPath('data.0.undo_result.removed.enrollment', 2);
        $this->postJson("/api/v1/coordinator-imports/$wrong/undo")->assertStatus(409);
        $this->assertDatabaseHas('audit_logs', ['action' => 'import.undone']);

        // A student already placed is kept (and the reason is given); the unused one is removed.
        $second = $this->importStudents($actor, $program, $term, [$row('900003', 'Carl'), $row('900004', 'Dina')]);
        $carl = StudentEnrollment::whereHas('student', fn ($q) => $q->where('student_number', '900003'))->sole();
        Placement::factory()->create(['student_enrollment_id' => $carl->id, 'status' => 'approved']);
        $result = $this->postJson("/api/v1/coordinator-imports/$second/undo")->assertOk()->json();
        $this->assertSame(1, $result['removed']['enrollment']);
        $this->assertNotEmpty($result['kept']);
        $this->assertStringContainsString('placements', implode(' ', array_column($result['kept'], 'why')));
        $this->assertDatabaseHas('student_enrollments', ['id' => $carl->id]);
        $this->assertDatabaseMissing('students', ['student_number' => '900004']);

        // Only the person who imported it can undo it.
        $other = User::factory()->withRole(Role::Coordinator)->create();
        $other->programs()->attach($program);
        $this->actingAs($other)->postJson("/api/v1/coordinator-imports/$second/undo")->assertNotFound();
    }

    public function test_program_capacity_lists_full_names_and_slots_taken(): void
    {
        [, $program, $term] = $this->coordinator();
        $host = HostEstablishment::factory()->create();
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => 8]);
        $this->getJson("/api/v1/hosts/$host->id/capacities")->assertOk()
            ->assertJsonPath('data.0.capacity', 8)
            ->assertJsonPath('data.0.program_code', 'BSA')
            ->assertJsonPath('data.0.term_label', 'AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026')
            ->assertJsonPath('data.0.used', 0);
    }

    public function test_student_history_shows_the_full_term_name_and_each_requirement(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        $this->postJson('/api/v1/students/manual', $this->student() + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertCreated();
        $enrollment = StudentEnrollment::sole();
        $history = $this->getJson("/api/v1/coordinator-students/$enrollment->id/history")->assertOk()
            ->assertJsonPath('enrollments.0.term_label', 'AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026')->json();
        $this->assertIsArray($history['enrollments'][0]['requirements']);
        $this->assertIsArray($history['student']['skills']);
    }

    public function test_any_year_level_from_one_up_can_be_added(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        // No 5th-year limit: a 7th-year (irregular) student is accepted; 0 is not a year level.
        $this->postJson('/api/v1/students/manual', $this->student(['year_level' => 7]) + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertCreated();
        $this->assertSame(7, (int) StudentEnrollment::sole()->year_level);
        $this->postJson('/api/v1/students/manual', $this->student(['student_id' => '150124', 'email' => 'zero@example.test', 'year_level' => 0]) + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertStatus(422);
    }

    public function test_the_middle_name_is_the_middle_initial_only(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        $this->postJson('/api/v1/students/manual', $this->student(['middle_name' => 'Larica']) + ['program_id' => $program->id, 'academic_term_id' => $term->id])
            ->assertStatus(422)->assertJsonValidationErrors('middle_name');
        $this->postJson('/api/v1/students/manual', $this->student(['middle_name' => 'e']) + ['program_id' => $program->id, 'academic_term_id' => $term->id])->assertCreated();
        $this->assertStringContainsString('E.', StudentEnrollment::sole()->student->user->name);
    }
}
