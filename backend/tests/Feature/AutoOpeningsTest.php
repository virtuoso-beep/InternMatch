<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\Program;
use App\Models\ProgramTerm;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\AutoOpenings;
use App\Services\OpportunityEligibility;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

/** The coordinator only sets a company's slots; the opening students see is made and kept in step automatically. */
class AutoOpeningsTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function setupCompany(): array
    {
        $program = Program::factory()->create();
        $term = AcademicTerm::factory()->create();
        $host = HostEstablishment::factory()->create(['name' => 'Tagum City Jail', 'industry' => 'Corrections']);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        // A valid MOA for the program: it links the company to the coordinator's program and lets students see it.
        Moa::factory()->create(['host_establishment_id' => $host->id, 'effective_on' => today()->subMonth(), 'expires_on' => today()->addYear()])
            ->programs()->attach($program);

        return [$program, $term, $host, $coordinator];
    }

    private function setSlots(User $coordinator, HostEstablishment $host, Program $program, AcademicTerm $term, int $slots)
    {
        return $this->actingAs($coordinator)->putJson('/api/v1/hosts/'.$host->id.'/capacities', ['capacities' => [
            ['program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => $slots],
        ]]);
    }

    private function auto(HostEstablishment $host, AcademicTerm $term): ?Opportunity
    {
        return Opportunity::where('source_id', AutoOpenings::sourceId($host->id, $term->id))->first();
    }

    public function test_setting_slots_makes_an_opening_students_can_see(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 5)->assertSuccessful();

        $opening = $this->auto($host, $term);
        $this->assertNotNull($opening);
        $this->assertSame('published', $opening->status->value);
        $this->assertSame('Practicum at Tagum City Jail', $opening->title);
        $this->assertSame(5, (int) $opening->programs()->whereKey($program->id)->first()->pivot->capacity);
        $this->assertFalse((bool) $opening->is_synthetic);

        $enrollment = StudentEnrollment::factory()->create(['program_term_id' => ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => $term->id])->id]);
        $this->assertNotNull(app(OpportunityEligibility::class)->inspect($enrollment->fresh(), $opening->fresh()));
        $this->assertDatabaseHas('audit_logs', ['action' => 'opportunity.auto_created']);
    }

    public function test_changing_slots_updates_and_zero_closes_without_deleting(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 5)->assertSuccessful();
        $this->setSlots($coordinator, $host, $program, $term, 8)->assertSuccessful();
        $this->assertSame(8, (int) $this->auto($host, $term)->programs()->first()->pivot->capacity);
        $this->assertSame(1, Opportunity::count());

        $this->setSlots($coordinator, $host, $program, $term, 0)->assertSuccessful();
        $this->assertSame('closed', $this->auto($host, $term)->status->value);
        $this->assertSame(1, Opportunity::count());
    }

    public function test_a_hand_made_opening_takes_over_so_the_company_is_not_listed_twice(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 5)->assertSuccessful();
        $this->actingAs($coordinator)->postJson('/api/v1/opportunities', ['host_establishment_id' => $host->id, 'academic_term_id' => $term->id,
            'title' => 'Records clerk', 'description' => 'Records', 'tasks' => 'Filing', 'status' => 'published',
            'programs' => [['program_id' => $program->id, 'capacity' => 2]], 'competency_ids' => []])->assertCreated();

        // Never used, so the automatic copy is removed and only the coordinator's own opening is left.
        $this->assertNull($this->auto($host, $term));
        $this->assertSame(1, Opportunity::count());
    }

    public function test_an_automatic_opening_can_be_edited_archived_or_deleted_like_any_other(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 5)->assertSuccessful();
        $opening = $this->auto($host, $term);

        // Edited by hand: it becomes the coordinator's own, keeps its edits and no second automatic one appears.
        $this->actingAs($coordinator)->putJson('/api/v1/opportunities/'.$opening->id, ['host_establishment_id' => $host->id, 'academic_term_id' => $term->id,
            'title' => 'Jail records assistant', 'description' => 'x', 'tasks' => 'x', 'status' => 'published',
            'programs' => [['program_id' => $program->id, 'capacity' => 3]], 'competency_ids' => []])->assertOk();
        $this->assertSame('EDITED-'.AutoOpenings::sourceId($host->id, $term->id), $opening->fresh()->source_id);
        $this->setSlots($coordinator, $host, $program, $term, 6)->assertSuccessful();
        $this->assertSame('Jail records assistant', $opening->fresh()->title);
        $this->assertSame(1, Opportunity::count());

        // Archived: stays archived when the slots change.
        $other = HostEstablishment::factory()->create();
        Moa::factory()->create(['host_establishment_id' => $other->id, 'effective_on' => today()->subMonth(), 'expires_on' => today()->addYear()])->programs()->attach($program);
        $this->setSlots($coordinator, $other, $program, $term, 4)->assertSuccessful();
        $archived = $this->auto($other, $term);
        $this->postJson('/api/v1/opportunities/'.$archived->id.'/archive')->assertSuccessful();
        $this->setSlots($coordinator, $other, $program, $term, 7)->assertSuccessful();
        $this->assertNotNull($archived->fresh()->archived_at);

        // Deleted: gone, and a company profile edit does not bring it back.
        $third = HostEstablishment::factory()->create();
        Moa::factory()->create(['host_establishment_id' => $third->id, 'effective_on' => today()->subMonth(), 'expires_on' => today()->addYear()])->programs()->attach($program);
        $this->setSlots($coordinator, $third, $program, $term, 2)->assertSuccessful();
        $this->deleteJson('/api/v1/opportunities/'.$this->auto($third, $term)->id)->assertSuccessful();
        $this->patchJson('/api/v1/hosts/'.$third->id, ['name' => 'Renamed office'])->assertSuccessful();
        $this->assertNull($this->auto($third, $term));
    }

    public function test_company_name_change_shows_on_the_opening_and_closed_semesters_are_left_alone(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 5)->assertSuccessful();
        $this->actingAs($coordinator)->patchJson('/api/v1/hosts/'.$host->id, ['name' => 'Tagum City Jail Male Dormitory'])->assertSuccessful();
        $this->assertSame('Practicum at Tagum City Jail Male Dormitory', $this->auto($host, $term)->title);

        $closed = AcademicTerm::factory()->create(['is_active' => false]);
        $this->assertFalse(AutoOpenings::sync($host->id, $closed->id));
        $this->assertNull($this->auto($host, $closed));
    }

    public function test_in_campus_training_is_never_an_opening_or_a_recommendation(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 30)->assertSuccessful();
        $opening = $this->auto($host, $term);
        $enrollment = StudentEnrollment::factory()->create(['program_term_id' => ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => $term->id])->id]);
        $this->assertNotNull(app(OpportunityEligibility::class)->inspect($enrollment->fresh(), $opening->fresh()));

        // A list saved before the company is marked in-campus.
        $generation = (string) Str::uuid();
        \DB::table('recommendation_generations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $enrollment->id, 'created_by' => $coordinator->id, 'generated_at' => now()]);
        \DB::table('recommendations')->insert(['generation_id' => $generation, 'student_enrollment_id' => $enrollment->id, 'opportunity_id' => $opening->id, 'similarity_score' => 0.8, 'distance_km' => 2, 'capacity_at_time' => 2, 'moa_status_at_time' => 'active', 'rank' => 1, 'ranking_method' => 'cosine_with_placement_criteria', 'snapshot' => '{}', 'generated_at' => now()]);
        $this->actingAs($enrollment->student->user)->getJson('/api/v1/enrollments/'.$enrollment->id.'/recommendations')->assertOk()->assertJsonCount(1, 'data');

        $this->actingAs($coordinator)->patchJson('/api/v1/hosts/'.$host->id, ['in_campus' => true])->assertSuccessful()->assertJsonPath('data.in_campus', true);
        // Still open (it is required, not closed), but never a choice: not eligible, so never recommended or placed.
        $this->assertSame('published', $opening->fresh()->status->value);
        $this->assertNull(app(OpportunityEligibility::class)->inspect($enrollment->fresh(), $opening->fresh()));

        // The student sees it as required training, not among the openings to choose from.
        $student = $enrollment->student->user;
        $this->actingAs($student)->getJson('/api/v1/enrollments/'.$enrollment->id.'/opportunities')->assertOk()
            ->assertJsonCount(0, 'data')->assertJsonPath('required.0.host_name', 'Tagum City Jail');
        $this->getJson('/api/v1/enrollments/'.$enrollment->id.'/recommendations')->assertOk()->assertJsonCount(0, 'data');
        $this->actingAs($coordinator)->getJson('/api/v1/recommendation-reviews')->assertOk()->assertJsonCount(0, 'data');

        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $supervisor->hostEstablishments()->attach($host);
        $this->actingAs($supervisor)->patchJson('/api/v1/hosts/'.$host->id, ['in_campus' => false])->assertForbidden();
    }

    public function test_a_real_student_counts_only_real_agreements(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 5)->assertSuccessful();
        $opening = $this->auto($host, $term);
        $enrollment = StudentEnrollment::factory()->create(['program_term_id' => ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => $term->id])->id]);
        $this->assertNotNull(app(OpportunityEligibility::class)->inspect($enrollment->fresh(), $opening->fresh()));

        // The company's only agreement is test data: a real student no longer sees the company.
        Moa::where('host_establishment_id', $host->id)->update(['is_synthetic' => true]);
        $this->assertNull(app(OpportunityEligibility::class)->inspect($enrollment->fresh(), $opening->fresh()));
    }

    public function test_station_rotation_frees_a_seat_when_a_week_ends_but_other_programs_do_not(): void
    {
        [$program, $term, $host, $coordinator] = $this->setupCompany();
        $this->setSlots($coordinator, $host, $program, $term, 1)->assertSuccessful();
        $opening = $this->auto($host, $term);
        $pt = ProgramTerm::factory()->create(['program_id' => $program->id, 'academic_term_id' => $term->id]);
        // One finished week used the only seat.
        Placement::factory()->create(['student_enrollment_id' => StudentEnrollment::factory()->create(['program_term_id' => $pt->id])->id,
            'host_establishment_id' => $host->id, 'opportunity_id' => $opening->id, 'status' => 'completed',
            'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => today()->subDays(13), 'ends_on' => today()->subDays(7), 'completed_at' => now()->subDays(7), 'completed_by' => $coordinator->id]);
        $next = StudentEnrollment::factory()->create(['program_term_id' => $pt->id]);

        // A one-placement program: the seat stays used for the semester.
        $this->assertNull(app(OpportunityEligibility::class)->inspect($next->fresh(), $opening->fresh()));

        // BSCRIM (station rotation): a seat is for one week, so the finished week gives it back.
        config(['internmatch.rotation.programs' => [$program->code]]);
        $this->assertNotNull(app(OpportunityEligibility::class)->inspect($next->fresh(), $opening->fresh()));
    }

    public function test_a_test_semester_gets_a_test_opening(): void
    {
        [$program, , $host] = $this->setupCompany();
        $testTerm = AcademicTerm::factory()->create(['is_synthetic' => true]);
        \DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => $testTerm->id, 'capacity' => 4]);
        $this->artisan('internmatch:sync-openings')->assertSuccessful();
        $this->assertTrue((bool) $this->auto($host, $testTerm)->is_synthetic);
    }

    public function test_a_semester_that_begins_gets_the_company_slots_of_the_one_before_automatically(): void
    {
        [$program, $earlier, $host, $coordinator] = $this->setupCompany();
        $earlier->update(['starts_on' => '2026-08-10', 'ends_on' => '2026-12-18']);
        $this->setSlots($coordinator, $host, $program, $earlier, 4)->assertSuccessful();
        $this->travelTo(now()->setDate(2027, 1, 5));
        $next = AcademicTerm::factory()->create(['starts_on' => '2027-01-05', 'ends_on' => '2027-05-31', 'is_active' => true]);

        $this->assertSame(1, AutoOpenings::carryForward());
        $this->assertSame(4, (int) DB::table('host_program_capacity')->where('academic_term_id', $next->id)->value('capacity'));
        AutoOpenings::syncAll();
        $this->assertNotNull($this->auto($host, $next));
        $this->assertDatabaseHas('audit_logs', ['action' => 'company_slots.carried_forward', 'subject_id' => $next->id]);
    }

    public function test_carrying_forward_never_changes_a_semester_that_already_has_slots_or_a_future_one(): void
    {
        [$program, $earlier, $host, $coordinator] = $this->setupCompany();
        $earlier->update(['starts_on' => '2026-08-10', 'ends_on' => '2026-12-18']);
        $this->setSlots($coordinator, $host, $program, $earlier, 4)->assertSuccessful();
        $this->travelTo(now()->setDate(2027, 1, 5));
        $own = AcademicTerm::factory()->create(['starts_on' => '2027-01-05', 'ends_on' => '2027-05-31', 'is_active' => true]);
        $this->setSlots($coordinator, $host, $program, $own, 9)->assertSuccessful();
        $future = AcademicTerm::factory()->create(['starts_on' => '2027-08-10', 'ends_on' => '2027-12-18', 'is_active' => true]);

        $this->assertSame(0, AutoOpenings::carryForward());
        $this->assertSame(9, (int) DB::table('host_program_capacity')->where('academic_term_id', $own->id)->value('capacity'));
        $this->assertFalse(DB::table('host_program_capacity')->where('academic_term_id', $future->id)->exists());
    }
}
