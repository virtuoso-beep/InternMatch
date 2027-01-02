<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\PlacementListSubmission;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\DeanApprovals;
use App\Services\FinalPlacementList;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

/** The final placement list made from saved placements: checks, changes after approval, finished batches, start rule. */
class FinalPlacementListTest extends TestCase
{
    use LazilyRefreshDatabase;

    private ProgramTerm $term;

    private User $coordinator;

    private User $dean;

    private User $supervisor;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        Notification::fake();
        $this->term = ProgramTerm::factory()->create();
        $this->coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->coordinator->programs()->attach($this->term->program_id);
        $this->supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $this->dean = User::factory()->withRole(Role::Dean)->create();
        $this->dean->programs()->attach($this->term->program_id);
    }

    private function enrollment(string $name, array $with = []): StudentEnrollment
    {
        $enrollment = StudentEnrollment::factory()->create(['program_term_id' => $this->term->id]);
        $enrollment->student->user->update(['name' => $name]);
        if ($with !== []) {
            DB::table('student_enrollments')->where('id', $enrollment->id)->update($with);
        }

        return $enrollment;
    }

    private function host(string $name, ?int $slots = 5, ?array $moa = []): HostEstablishment
    {
        $host = HostEstablishment::factory()->create(['name' => $name]);
        if ($slots !== null) {
            DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $this->term->program_id,
                'academic_term_id' => $this->term->academic_term_id, 'capacity' => $slots]);
        }
        if ($moa !== null) {
            Moa::factory()->create(['host_establishment_id' => $host->id, ...$moa])->programs()->attach($this->term->program_id);
        }

        return $host;
    }

    private function place(StudentEnrollment $enrollment, HostEstablishment $host, string $status = 'approved', array $with = []): Placement
    {
        return Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'status' => $status,
            'opportunity_id' => Opportunity::factory()->create(['host_establishment_id' => $host->id, 'academic_term_id' => $this->term->academic_term_id])->id,
            'supervisor_id' => $this->supervisor->id, 'completed_at' => $status === 'completed' ? now() : null,
            'host_establishment_id' => $host->id, 'starts_on' => '2026-08-10', 'ends_on' => '2026-12-18', ...$with]);
    }

    private function page(?User $as = null, string $more = '')
    {
        return $this->actingAs($as ?? $this->coordinator)->getJson("/api/v1/placement-lists/batch?with=list&academic_term_id={$this->term->academic_term_id}$more")->assertOk();
    }

    private function send(array $more = [])
    {
        return $this->actingAs($this->coordinator)->post('/api/v1/placement-lists',
            ['program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id, ...$more], ['Accept' => 'application/json']);
    }

    private function approve(int $id): void
    {
        $this->actingAs($this->dean)->postJson("/api/v1/placement-lists/$id/approve")->assertOk();
    }

    private function blocked(Placement $placement): ?string
    {
        return DeanApprovals::placementBlock($placement->id, $this->term->program_id);
    }

    public function test_the_system_makes_the_list_and_its_pdf_from_the_approved_placements(): void
    {
        $bank = $this->host('Sample Bank');
        $this->place($this->enrollment('Bea Sample'), $bank);
        $this->place($this->enrollment('Ana Sample'), $bank);
        $this->place($this->enrollment('Cancelled Sample'), $bank, 'cancelled');
        $page = $this->page()->assertJsonPath('can_submit', true)->assertJsonPath('status', 'not_submitted')->assertJsonPath('finished', false)
            ->assertJsonCount(2, 'list.students')->assertJsonPath('list.students.0.student', 'Ana Sample')->assertJsonPath('list.students.0.places.0.company', 'Sample Bank')
            ->assertJsonPath('list.students.0.places.0.starts_on', '2026-08-10');

        $id = $this->send(['fingerprint' => $page->json('list.fingerprint')])->assertCreated()->assertJsonPath('data.is_pdf', true)->assertJsonPath('data.student_count', 2)->json('data.id');
        $row = PlacementListSubmission::findOrFail($id);
        $this->assertStringStartsWith('%PDF', (string) Storage::disk('local')->get($row->file_path));
        $this->actingAs($this->dean)->get("/api/v1/placement-lists/$id/file")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        $this->getJson("/api/v1/placement-lists/$id/students")->assertOk()->assertJsonCount(2, 'students')->assertJsonPath('students.1.student', 'Bea Sample');
        $this->assertArrayNotHasKey('items', $this->getJson('/api/v1/placement-lists')->json('data.0'));
    }

    public function test_a_list_that_changed_while_checking_is_not_sent_and_an_empty_one_cannot_be_sent(): void
    {
        $this->page()->assertJsonPath('can_submit', false)->assertJsonCount(0, 'list.students');
        $this->send()->assertUnprocessable();
        $this->send(['file' => UploadedFile::fake()->create('list.pdf', 10, 'application/pdf')])->assertUnprocessable();
        $bank = $this->host('Sample Bank');
        $this->place($this->enrollment('Ana Sample'), $bank);
        $seen = $this->page()->json('list.fingerprint');
        $this->place($this->enrollment('Bea Sample'), $bank);
        $this->send(['fingerprint' => $seen])->assertStatus(409);
        $this->assertSame(0, PlacementListSubmission::count());
        $this->assertSame([], Storage::disk('local')->allFiles());
        $this->send(['fingerprint' => $this->page()->json('list.fingerprint')])->assertCreated();
    }

    public function test_the_sent_list_stays_the_same_while_the_dean_reviews(): void
    {
        $bank = $this->host('Sample Bank');
        $this->place($this->enrollment('Ana Sample'), $bank);
        $id = $this->send()->json('data.id');
        $this->place($this->enrollment('Bea Sample'), $bank);
        $this->page()->assertJsonPath('status', 'pending')->assertJsonPath('can_submit', false)->assertJsonCount(1, 'list.students')->assertJsonPath('list.not_ready', null);
        $this->actingAs($this->dean)->getJson("/api/v1/placement-lists/$id/students")->assertJsonCount(1, 'students');
    }

    public function test_not_ready_shows_students_without_company_missing_agreements_and_full_companies(): void
    {
        $this->enrollment('No Company Sample');
        $this->place($this->enrollment('Waiting Sample'), $this->host('Any Office'), 'pending');
        $this->enrollment('Withdrawn Sample', ['status' => 'withdrawn']);
        $this->place($this->enrollment('Ana Sample'), $this->host('No Agreement Office', 5, null));
        $this->place($this->enrollment('Bea Sample'), $this->host('Ends Early Office', 5, ['expires_on' => '2026-10-01']));
        $this->place($this->enrollment('Cora Sample'), $this->host('Good Office'));
        $school = $this->host('School Office', null, null);
        DB::table('host_establishments')->where('id', $school->id)->update(['in_campus' => true]);
        $this->place($this->enrollment('Dina Sample'), $school);
        $full = $this->host('Full Office', 1);
        $this->place($this->enrollment('Ella Sample'), $full);
        $this->place($this->enrollment('Fe Sample'), $full);

        $page = $this->page();
        $this->assertSame([['name' => 'No Company Sample', 'waiting' => false], ['name' => 'Waiting Sample', 'waiting' => true]], $page->json('list.not_ready.no_company'));
        $this->assertEqualsCanonicalizing([['company' => 'No Agreement Office', 'students' => 1, 'none' => true], ['company' => 'Ends Early Office', 'students' => 1, 'none' => false]],
            $page->json('list.not_ready.agreement'));
        $this->assertSame([['company' => 'Full Office', 'students' => 2, 'slots' => 1]], $page->json('list.not_ready.slots'));
        // It is a reminder, not a wall: the list can be sent, and the Dean sees the same notes.
        $id = $this->send()->assertCreated()->json('data.id');
        $this->actingAs($this->dean)->getJson("/api/v1/placement-lists/$id/students")->assertJsonPath('not_ready.slots.0.company', 'Full Office');
    }

    public function test_after_approval_only_listed_students_start_and_only_the_changes_are_sent(): void
    {
        $bank = $this->host('Sample Bank');
        $office = $this->host('Sample Office');
        $ana = $this->place($this->enrollment('Ana Sample'), $bank);
        $bea = $this->place($this->enrollment('Bea Sample'), $bank);
        $cora = $this->place($this->enrollment('Cora Sample'), $bank);
        $this->assertStringContainsString('not approved the final placement list', (string) $this->blocked($ana));
        $this->approve($this->send()->json('data.id'));
        $this->assertNull($this->blocked($ana));
        $this->page()->assertJsonPath('status', 'approved')->assertJsonPath('can_submit', false)->assertJsonCount(0, 'list.changes');
        $this->send()->assertStatus(409);

        // New dates alone are not a change for the Dean.
        $ana->update(['ends_on' => '2026-12-20']);
        $this->page()->assertJsonPath('can_submit', false);

        $late = $this->place($this->enrollment('Late Sample'), $bank);
        $bea->update(['host_establishment_id' => $office->id, 'moa_id' => Moa::where('host_establishment_id', $office->id)->value('id'),
            'opportunity_id' => Opportunity::factory()->create(['host_establishment_id' => $office->id, 'academic_term_id' => $this->term->academic_term_id])->id]);
        $cora->update(['status' => 'cancelled']);
        $this->assertStringContainsString('not on the list the Dean approved', (string) $this->blocked($late));
        $this->assertNotNull($this->blocked($bea->fresh()));
        $this->actingAs($this->coordinator)->postJson("/api/v1/placements/{$late->id}/start")->assertUnprocessable();
        $page = $this->page()->assertJsonPath('can_submit', true)->assertJsonPath('status', 'approved');
        $this->assertSame([['Bea Sample', 'moved', ['Sample Bank'], ['Sample Office']], ['Cora Sample', 'removed', ['Sample Bank'], []], ['Late Sample', 'added', [], ['Sample Bank']]],
            array_map(fn ($c) => [$c['student'], $c['type'], $c['from'], $c['to']], $page->json('list.changes')));

        // While the Dean reviews the changes, students already approved can still start.
        $changes = $this->send()->assertCreated()->assertJsonPath('data.version', 2)->assertJsonCount(3, 'data.changes')->json('data.id');
        $this->assertNull($this->blocked($ana));
        $this->assertNotNull($this->blocked($late));
        $this->approve($changes);
        $this->assertNull($this->blocked($late));
        $this->assertNull($this->blocked($bea->fresh()));
        $this->page()->assertJsonPath('can_submit', false)->assertJsonCount(0, 'list.changes');
        $this->actingAs($this->dean)->get("/api/v1/placement-lists/$changes/slip")->assertOk();
    }

    public function test_returned_changes_keep_the_approved_list_and_undoing_them_needs_nothing_more(): void
    {
        $bank = $this->host('Sample Bank');
        $ana = $this->place($this->enrollment('Ana Sample'), $bank);
        $this->approve($this->send()->json('data.id'));
        $late = $this->place($this->enrollment('Late Sample'), $bank);
        $id = $this->send()->json('data.id');
        $this->actingAs($this->dean)->postJson("/api/v1/placement-lists/$id/return", ['remarks' => 'Not yet please'])->assertOk();
        $this->assertNull($this->blocked($ana));
        $this->page()->assertJsonPath('status', 'returned')->assertJsonPath('can_submit', true);
        $late->update(['status' => 'cancelled']);
        $this->page()->assertJsonPath('status', 'approved')->assertJsonPath('can_submit', false);
    }

    public function test_a_list_sent_as_a_file_only_still_clears_the_whole_batch(): void
    {
        $ana = $this->place($this->enrollment('Ana Sample'), $this->host('Sample Bank'));
        $old = PlacementListSubmission::create(['program_id' => $this->term->program_id, 'academic_term_id' => $this->term->academic_term_id, 'version' => 1, 'disk' => 'local',
            'file_path' => 'placement-lists/old.pdf', 'original_filename' => 'old.pdf', 'mime_type' => 'application/pdf', 'file_size' => 1, 'status' => 'pending',
            'submitted_by' => $this->coordinator->id, 'submitted_at' => now()]);
        $this->page()->assertJsonPath('status', 'pending')->assertJsonCount(1, 'list.students')->assertJsonPath('versions.0.student_count', null);
        $this->actingAs($this->dean)->getJson("/api/v1/placement-lists/{$old->id}/students")->assertJsonPath('students', null);
        $this->approve($old->id);
        $this->assertNull($this->blocked($ana));
        $this->page()->assertJsonPath('status', 'approved')->assertJsonPath('can_submit', false);
    }

    public function test_a_finished_batch_is_for_records(): void
    {
        $bank = $this->host('Sample Bank', 1, null);
        $done = $this->place($this->enrollment('Ana Sample'), $bank, 'completed');
        $this->page()->assertJsonPath('finished', true)->assertJsonPath('can_submit', true)->assertJsonPath('list.not_ready', null);
        $this->send()->assertCreated()->assertJsonPath('data.finished', true);
        $this->actingAs($this->dean)->getJson('/api/v1/placement-lists')->assertJsonPath('data.0.finished', true);
        $done->update(['status' => 'active', 'completed_at' => null]);
        $this->getJson('/api/v1/placement-lists')->assertJsonPath('data.0.finished', false);
    }

    public function test_test_and_real_records_never_mix(): void
    {
        $bank = $this->host('Sample Bank');
        $this->place($this->enrollment('Real Sample'), $bank);
        $test = $this->place($this->enrollment('Test Sample', ['is_synthetic' => true]), $bank);
        DB::table('placements')->where('id', $test->id)->update(['is_synthetic' => true]);
        $this->enrollment('Test Without Company', ['is_synthetic' => true]);
        $this->page()->assertJsonCount(1, 'list.students')->assertJsonPath('list.students.0.student', 'Real Sample')->assertJsonCount(0, 'list.not_ready.no_company');
        $this->page(null, '&include_synthetic=1')->assertJsonCount(1, 'list.students')->assertJsonPath('list.students.0.student', 'Test Sample')->assertJsonCount(1, 'list.not_ready.no_company');
        $this->approve($this->send()->json('data.id'));
        $this->assertNotNull($this->blocked($test));
    }

    public function test_only_people_of_the_program_see_the_students(): void
    {
        $this->place($this->enrollment('Ana Sample'), $this->host('Sample Bank'));
        $id = $this->send()->json('data.id');
        $foreign = User::factory()->withRole(Role::Coordinator)->create();
        $foreign->programs()->attach(Program::factory()->create()->id);
        foreach ([$foreign, User::factory()->withRole(Role::Student)->create(), User::factory()->withRole(Role::Supervisor)->create()] as $user) {
            $this->actingAs($user)->getJson("/api/v1/placement-lists/$id/students")->assertForbidden();
        }
        $this->actingAs(User::factory()->withRole(Role::Admin)->create())->getJson("/api/v1/placement-lists/$id/students")->assertOk();
    }

    public function test_a_station_rotation_shows_each_student_once_and_counts_seats_by_week(): void
    {
        $this->term->program->update(['code' => 'BSCRIM']);
        $jail = $this->host('Sample Jail', 1);
        $fire = $this->host('Sample Fire Station', 1);
        $ana = $this->enrollment('Ana Sample');
        $bea = $this->enrollment('Bea Sample');
        $week1 = ['starts_on' => '2026-08-10', 'ends_on' => '2026-08-15'];
        $week2 = ['starts_on' => '2026-08-17', 'ends_on' => '2026-08-22'];
        $this->place($ana, $jail, 'completed', $week1);
        $this->place($bea, $fire, 'completed', $week1);
        $this->place($ana, $fire, 'active', $week2);
        $this->place($bea, $jail, 'active', $week2);
        $this->page()->assertJsonCount(2, 'list.students')->assertJsonCount(2, 'list.students.0.places')->assertJsonCount(0, 'list.not_ready.slots');
        $this->place($this->enrollment('Cora Sample'), $jail, 'active', $week2);
        $this->page()->assertJsonPath('list.not_ready.slots.0', ['company' => 'Sample Jail', 'students' => 2, 'slots' => 1]);
        // The next station is a change only when it is a company the Dean has not seen for that student.
        $this->approve($this->send()->json('data.id'));
        $this->place($this->enrollment('Dina Sample'), $this->host('New Station'), 'active', $week2);
        $this->page()->assertJsonCount(1, 'list.changes')->assertJsonPath('list.changes.0.type', 'added');
    }

    public function test_the_page_costs_the_same_with_more_students(): void
    {
        $bank = $this->host('Sample Bank', 100);
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->page();

            return count(DB::getQueryLog());
        };
        $this->place($this->enrollment('Student 0'), $bank);
        $one = $count();
        for ($i = 1; $i < 12; $i++) {
            $this->place($this->enrollment('Student '.$i), $bank);
        }
        $this->assertSame($one, $count());
        $this->assertCount(12, FinalPlacementList::students($this->term->program_id, $this->term->academic_term_id, false));
    }
}
