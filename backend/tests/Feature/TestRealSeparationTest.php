<?php

namespace Tests\Feature;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Program;
use App\Models\Student;
use App\Models\User;
use App\Notifications\PasswordResetLink;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * Test data and real data are separate worlds: a test record and a real record may share a Student ID or e-mail,
 * neither world ever matches, changes or renames the other, and sign-in picks the world from the Test data switch.
 */
class TestRealSeparationTest extends TestCase
{
    use LazilyRefreshDatabase;

    private const NEW_PASSWORD = 'Reset-Passw0rd-2026!';

    /** A student account (with its Student ID) in one world. */
    private function account(bool $test, string $number = '150123', string $email = 'ana.cruz@example.com', string $name = 'Ana Cruz', string $password = 'password'): Student
    {
        $user = User::factory()->withRole(Role::Student)->create(['name' => $name, 'email' => $email, 'password' => $password, 'is_synthetic' => $test]);
        $student = (new Student(['user_id' => $user->id, 'student_number' => $number]))->forceFill(['is_synthetic' => $test]);
        $student->save();

        return $student;
    }

    private function coordinator(): array
    {
        $program = Program::factory()->create(['code' => 'BSA', 'name' => 'BS Accountancy', 'required_ojt_hours' => 400]);
        $term = AcademicTerm::factory()->create();
        $actor = User::factory()->withRole(Role::Coordinator)->create();
        $actor->programs()->attach($program);
        $this->actingAs($actor);

        return [$actor, $program, $term];
    }

    private function import(Program $program, AcademicTerm $term, array $row, bool $test): array
    {
        $id = (string) Str::uuid();
        DB::table('excel_imports')->insert(['id' => $id, 'user_id' => auth()->id(), 'module' => 'student', 'filename' => 's.xlsx', 'workbook' => '[]', 'created_at' => now(), 'updated_at' => now()]);
        $flag = $test ? '?include_synthetic=1' : '';
        $preview = $this->postJson("/api/v1/coordinator-imports/$id/preview$flag", ['program_id' => $program->id, 'academic_term_id' => $term->id,
            'rows' => [array_replace(['kind' => 'student', 'student_id' => '150123', 'first_name' => 'Ana', 'middle_name' => '', 'last_name' => 'Cruz', 'program' => 'BSA', 'year_level' => '4', 'email' => 'ana.cruz@example.com'], $row)]])->assertOk()->json();
        $result = $this->postJson("/api/v1/coordinator-imports/$id/confirm$flag", ['revision' => $preview['revision']]);

        return [$preview, $result];
    }

    private function snapshot(Student $student): array
    {
        $student->refresh()->load('user');

        return [$student->student_number, $student->user->email, $student->user->name, $student->user->password, (bool) $student->is_synthetic, (bool) $student->user->is_synthetic, $student->enrollments()->count()];
    }

    public function test_the_database_allows_one_id_and_email_per_world_and_no_more(): void
    {
        $this->account(false);
        $this->account(true);
        $this->assertSame(2, Student::where('student_number', '150123')->count());
        $this->assertSame(2, User::where('email', 'ana.cruz@example.com')->count());

        $this->expectException(QueryException::class);
        $this->account(false, '150123', 'other@example.com');
    }

    public function test_importing_real_students_never_reads_or_changes_the_test_twin(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        $twin = $this->account(true, name: 'Ana Jr. Cruz');
        $before = $this->snapshot($twin);

        [$preview, $result] = $this->import($program, $term, [], false);
        $this->assertSame([], $preview['rows'][0]['errors']);
        $this->assertSame([], $preview['rows'][0]['warnings'] ?? [], 'A real import must not even mention the test record.');
        $result->assertOk()->assertJsonPath('successful', 1);

        $this->assertSame($before, $this->snapshot($twin));
        $real = Student::where('student_number', '150123')->where('is_synthetic', false)->sole();
        $this->assertNotSame($twin->id, $real->id);
        $this->assertFalse((bool) $real->user->is_synthetic);
        $this->assertFalse((bool) $real->enrollments()->sole()->is_synthetic);
    }

    public function test_importing_test_students_never_reads_or_changes_the_real_twin(): void
    {
        [, $program] = $this->coordinator();
        Notification::fake();
        $twin = $this->account(false, name: 'Ana Jr. Cruz');
        $before = $this->snapshot($twin);
        $testTerm = AcademicTerm::factory()->create(['is_synthetic' => true]);

        [$preview, $result] = $this->import($program, $testTerm, [], true);
        $this->assertSame([], $preview['rows'][0]['errors']);
        $result->assertOk()->assertJsonPath('successful', 1);

        $this->assertSame($before, $this->snapshot($twin));
        $test = Student::where('student_number', '150123')->where('is_synthetic', true)->sole();
        $this->assertTrue((bool) $test->user->is_synthetic);
        $this->assertTrue((bool) $test->enrollments()->sole()->is_synthetic);
    }

    public function test_importing_into_the_other_environments_semester_is_refused(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        $testTerm = AcademicTerm::factory()->create(['is_synthetic' => true]);
        $twin = $this->account(false);
        $before = $this->snapshot($twin);
        $id = (string) Str::uuid();
        DB::table('excel_imports')->insert(['id' => $id, 'user_id' => auth()->id(), 'module' => 'student', 'filename' => 's.xlsx', 'workbook' => '[]', 'created_at' => now(), 'updated_at' => now()]);
        $row = ['kind' => 'student', 'student_id' => '150123', 'first_name' => 'Ana', 'middle_name' => '', 'last_name' => 'Cruz', 'program' => 'BSA', 'year_level' => '4', 'email' => 'ana.cruz@example.com'];

        // Switch off into a test semester, and switch on into a real semester: both refused, nothing saved.
        $this->postJson("/api/v1/coordinator-imports/$id/preview", ['program_id' => $program->id, 'academic_term_id' => $testTerm->id, 'rows' => [$row]])->assertStatus(422);
        $this->postJson("/api/v1/coordinator-imports/$id/preview?include_synthetic=1", ['program_id' => $program->id, 'academic_term_id' => $term->id, 'rows' => [$row]])->assertStatus(422);
        $this->assertSame($before, $this->snapshot($twin));
        $this->assertSame(0, Student::where('is_synthetic', true)->count());
    }

    public function test_adding_a_student_by_hand_stays_in_its_world(): void
    {
        [, $program, $term] = $this->coordinator();
        Notification::fake();
        $twin = $this->account(true);
        $before = $this->snapshot($twin);
        $body = ['student_id' => '150123', 'first_name' => 'Ana', 'middle_name' => null, 'last_name' => 'Cruz', 'email' => 'ana.cruz@example.com', 'year_level' => 4,
            'program_id' => $program->id, 'academic_term_id' => $term->id];

        $this->postJson('/api/v1/students/manual', $body)->assertCreated();
        $this->assertSame($before, $this->snapshot($twin));
        $this->assertSame(1, Student::where('student_number', '150123')->where('is_synthetic', false)->count());
    }

    public function test_sign_in_picks_the_world_from_the_switch(): void
    {
        $real = $this->account(false, password: 'real-password');
        $test = $this->account(true, password: 'test-password');
        DB::table('users')->update(['status' => AccountStatus::Active->value]);

        // Switch off: only the real account. Its password works, the test account's does not.
        $this->postJson('/api/v1/login', ['email' => 'ana.cruz@example.com', 'password' => 'test-password'])->assertUnprocessable();
        $this->postJson('/api/v1/login', ['email' => 'ana.cruz@example.com', 'password' => 'real-password'])->assertOk()->assertJsonPath('data.id', $real->user_id);
        $this->postJson('/api/v1/logout');
        $this->postJson('/api/v1/login', ['email' => '150123', 'password' => 'real-password'])->assertOk()->assertJsonPath('data.id', $real->user_id);
        $this->postJson('/api/v1/logout');

        // Switch on: only the test account, by e-mail or Student ID.
        $this->postJson('/api/v1/login', ['email' => 'ana.cruz@example.com', 'password' => 'real-password', 'include_synthetic' => true])->assertUnprocessable();
        $this->postJson('/api/v1/login?include_synthetic=1', ['email' => 'ana.cruz@example.com', 'password' => 'test-password', 'include_synthetic' => true])->assertOk()->assertJsonPath('data.id', $test->user_id);
        $this->postJson('/api/v1/logout');
        $this->postJson('/api/v1/login', ['email' => '150123', 'password' => 'test-password', 'include_synthetic' => true])->assertOk()->assertJsonPath('data.id', $test->user_id);
        $this->postJson('/api/v1/logout');

        // A stale switch in the address never wins over the form's own value.
        $this->postJson('/api/v1/login?include_synthetic=1', ['email' => 'ana.cruz@example.com', 'password' => 'real-password', 'include_synthetic' => false])->assertOk()->assertJsonPath('data.id', $real->user_id);
    }

    public function test_password_reset_reaches_only_the_account_of_its_world(): void
    {
        Notification::fake();
        $real = $this->account(false);
        $test = $this->account(true);
        DB::table('users')->update(['status' => AccountStatus::Active->value]);

        $this->postJson('/api/v1/forgot-password', ['email' => 'ana.cruz@example.com', 'include_synthetic' => true])->assertStatus(202);
        Notification::assertSentTo($test->user, PasswordResetLink::class, fn (PasswordResetLink $n) => str_contains($n->toMail($test->user)->actionUrl, '&test=1'));
        Notification::assertNotSentTo($real->user, PasswordResetLink::class);

        // A test token resets only the test password, and cannot be used on the real account.
        $token = Password::broker()->createToken($test->user);
        $payload = ['email' => 'ana.cruz@example.com', 'token' => $token, 'password' => self::NEW_PASSWORD, 'password_confirmation' => self::NEW_PASSWORD];
        $this->postJson('/api/v1/reset-password', $payload)->assertUnprocessable();
        $realPassword = $real->user->fresh()->password;
        $this->postJson('/api/v1/reset-password', $payload + ['test' => true])->assertOk();
        $this->assertTrue(Hash::check(self::NEW_PASSWORD, $test->user->fresh()->password));
        $this->assertSame($realPassword, $real->user->fresh()->password);

        // Each world keeps its own reset token.
        Password::broker()->createToken($real->user);
        $this->assertDatabaseHas('password_reset_tokens', ['email' => 'ana.cruz@example.com']);
        Password::broker()->createToken($test->user);
        $this->assertDatabaseHas('password_reset_tokens', ['email' => 'test:ana.cruz@example.com']);
    }

    public function test_accounts_and_supervisors_are_created_in_their_own_world(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        $real = User::factory()->withRole(Role::Supervisor)->create(['email' => 'sup@example.com']);
        $this->actingAs($admin);
        $body = ['name' => 'Same Mail', 'email' => 'sup@example.com', 'password' => 'Long-Password-2026!', 'role' => 'supervisor', 'status' => 'active'];
        $this->postJson('/api/v1/users', $body)->assertUnprocessable()->assertJsonValidationErrors('email');
        $this->postJson('/api/v1/users?include_synthetic=1', $body)->assertCreated();
        $this->assertTrue((bool) User::where('email', 'sup@example.com')->where('is_synthetic', true)->sole()->is_synthetic);

        // A test company's new supervisor with the real supervisor's e-mail is a separate test account.
        Notification::fake();
        [$coordinator, $program] = $this->coordinator();
        $host = HostEstablishment::factory()->create(['is_synthetic' => true]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => AcademicTerm::factory()->create()->id, 'capacity' => 1, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('users')->where('email', 'sup@example.com')->where('is_synthetic', true)->delete();
        $before = $real->fresh()->only(['name', 'email', 'password', 'is_synthetic']);
        $this->postJson("/api/v1/hosts/{$host->id}/supervisors", ['name' => 'Test Sup', 'email' => 'sup@example.com'])->assertCreated();
        $this->assertSame($before, $real->fresh()->only(['name', 'email', 'password', 'is_synthetic']));
        $this->assertFalse($host->supervisors()->whereKey($real->id)->exists());
        $this->assertTrue((bool) $host->supervisors()->sole()->is_synthetic);
    }

    public function test_the_same_mobile_number_is_allowed_once_per_world(): void
    {
        $real = $this->account(false);
        $test = $this->account(true, '150124', 'test@example.com');
        DB::table('users')->update(['status' => AccountStatus::Active->value]);
        $real->user->profile()->create(['contact_number' => '09171234567']);

        $this->actingAs($test->user)->patchJson('/api/v1/profile', ['contact_number' => '09171234567'])->assertOk();
        $other = $this->account(false, '150125', 'other@example.com');
        DB::table('users')->where('id', $other->user_id)->update(['status' => AccountStatus::Active->value]);
        $this->actingAs($other->user->fresh())->patchJson('/api/v1/profile', ['contact_number' => '09171234567'])->assertUnprocessable()->assertJsonValidationErrors('contact_number');
    }
}
