<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\JournalEntry;
use App\Models\Placement;
use App\Models\ProgramTerm;
use App\Models\ProgramTermRequirement;
use App\Models\RequirementSubmission;
use App\Models\RequirementType;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Services\PlacementReadiness;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** The coordinator requirements page loads a page of enrollments in one request with a fixed number of queries. */
class RequirementTrackingTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function cohort(int $students, User $coordinator, ?StudentEnrollment $first = null): StudentEnrollment
    {
        $first ??= StudentEnrollment::factory()->create();
        $coordinator->programs()->syncWithoutDetaching([$first->programTerm->program_id]);
        $requirement = ProgramTermRequirement::query()->firstOrCreate(
            ['program_term_id' => $first->program_term_id, 'requirement_type_id' => ProgramTermRequirement::factory()->make()->requirement_type_id],
            ['is_required' => true, 'required_before_deployment' => true],
        );
        for ($i = 0; $i < $students; $i++) {
            $enrollment = StudentEnrollment::factory()->create(['program_term_id' => $first->program_term_id]);
            RequirementSubmission::factory()->create(['student_enrollment_id' => $enrollment->id, 'program_term_requirement_id' => $requirement->id, 'program_term_id' => $first->program_term_id]);
        }

        return $first;
    }

    private function queriesFor(User $user, string $url): int
    {
        DB::flushQueryLog();
        DB::enableQueryLog();
        $this->actingAs($user)->getJson($url)->assertOk();
        $count = count(DB::getQueryLog());
        DB::disableQueryLog();

        return $count;
    }

    public function test_query_count_does_not_grow_with_the_number_of_enrollments(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $first = $this->cohort(3, $coordinator);
        $small = $this->queriesFor($coordinator, '/api/v1/requirement-tracking?per_page=50');

        $this->cohort(25, $coordinator, $first);
        $large = $this->queriesFor($coordinator, '/api/v1/requirement-tracking?per_page=50');

        $this->assertSame($small, $large, "Query count grew from {$small} to {$large} when enrollments went from 4 to 29.");
        $this->assertLessThanOrEqual(25, $large);
    }

    public function test_returns_one_page_with_requirements_submissions_and_a_scope_wide_summary(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $first = $this->cohort(24, $coordinator);
        $response = $this->actingAs($coordinator)->getJson('/api/v1/requirement-tracking?per_page=10')->assertOk()
            ->assertJsonPath('total', 25)->assertJsonPath('last_page', 3)->assertJsonCount(10, 'data')
            ->assertJsonPath('summary.enrollments', 25)->assertJsonPath('summary.total', 25)
            ->assertJsonPath('summary.missing', 1);
        $row = collect($response->json('data'))->firstWhere('id', '!=', $first->id);
        $this->assertCount(1, $row['requirements']);
        $this->assertCount(1, $row['submissions']);
    }

    public function test_show_filters_and_counts_cover_every_student_not_one_page(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $first = $this->cohort(24, $coordinator); // 24 with a submission, the first one with nothing (missing)
        $ids = StudentEnrollment::where('program_term_id', $first->program_term_id)->whereKeyNot($first->id)->orderBy('id')->pluck('id');
        RequirementSubmission::whereIn('student_enrollment_id', $ids)->update(['status' => 'submitted']);
        RequirementSubmission::whereIn('student_enrollment_id', $ids->take(5))->update(['status' => 'approved']);

        $this->actingAs($coordinator)->getJson('/api/v1/requirement-tracking?per_page=10')->assertOk()
            ->assertJsonPath('student_counts', ['all' => 25, 'needs_review' => 19, 'missing' => 1, 'no_letter' => 0, 'complete' => 5]);
        // The filter pages through every matching student, not only the students of one page.
        $this->getJson('/api/v1/requirement-tracking?per_page=10&show=needs_review')->assertOk()
            ->assertJsonPath('total', 19)->assertJsonPath('last_page', 2)->assertJsonCount(10, 'data');
        $this->getJson('/api/v1/requirement-tracking?per_page=10&show=complete')->assertJsonPath('total', 5);
        $this->getJson('/api/v1/requirement-tracking?per_page=10&show=missing')->assertJsonPath('total', 1)->assertJsonPath('data.0.id', $first->id);
        $this->getJson('/api/v1/requirement-tracking?show=everything')->assertUnprocessable();

        // A coordinator-provided endorsement letter that is not uploaded yet is "no letter", not "missing". Each student
        // is in one group only (the next step), so the groups add up to "all": 1 + 19 + 5 + 0 = 25.
        $letter = RequirementType::factory()->create(['name' => 'Endorsement Letter', 'kind' => 'document', 'coordinator_provided' => true]);
        ProgramTermRequirement::factory()->create(['program_term_id' => $first->program_term_id, 'requirement_type_id' => $letter->id, 'is_required' => true]);
        $this->getJson('/api/v1/requirement-tracking?per_page=10')
            ->assertJsonPath('student_counts', ['all' => 25, 'needs_review' => 19, 'missing' => 1, 'no_letter' => 5, 'complete' => 0])
            ->assertJsonPath('summary.letters', ['covered' => 0, 'total' => 25])->assertJsonPath('summary.missing', 1);
    }

    public function test_scope_and_synthetic_switch(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $first = $this->cohort(2, $coordinator);
        // A test student sits in a test semester of the same program (never in the real one).
        $testBatch = ProgramTerm::factory()->create(['program_id' => $first->programTerm->program_id, 'academic_term_id' => AcademicTerm::factory()->create(['is_synthetic' => true])->id]);
        $synthetic = StudentEnrollment::factory()->create(['program_term_id' => $testBatch->id, 'is_synthetic' => true]);
        $other = StudentEnrollment::factory()->create();

        $ids = fn (string $url) => collect($this->actingAs($coordinator)->getJson($url)->assertOk()->json('data'))->pluck('id');
        $this->assertNotContains($synthetic->id, $ids('/api/v1/requirement-tracking'));
        $this->assertContains($synthetic->id, $ids('/api/v1/requirement-tracking?include_synthetic=1'));
        $this->assertNotContains($other->id, $ids('/api/v1/requirement-tracking?include_synthetic=1'));
        $this->assertNotContains($first->id, $ids('/api/v1/requirement-tracking?include_synthetic=1'));

        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->assertContains($other->id, collect($this->actingAs($admin)->getJson('/api/v1/requirement-tracking?per_page=50')->json('data'))->pluck('id'));
        foreach ([Role::Student, Role::Supervisor, Role::Dean] as $role) {
            $this->actingAs(User::factory()->withRole($role)->create())->getJson('/api/v1/requirement-tracking')->assertForbidden();
        }
    }

    public function test_approved_weekly_reports_meet_the_weekly_report_requirement_of_a_finished_internship(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $enrollment = StudentEnrollment::factory()->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);
        $type = RequirementType::where('code', RequirementType::WEEKLY_REPORT)->first() ?? RequirementType::factory()->create(['code' => RequirementType::WEEKLY_REPORT]);
        $type->forceFill(['kind' => 'document', 'coordinator_provided' => false])->save();
        $requirement = ProgramTermRequirement::factory()->create(['program_term_id' => $enrollment->program_term_id, 'requirement_type_id' => $type->id, 'is_required' => true]);
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id]);
        $log = fn (string $date) => DB::table('time_logs')->insert(['placement_id' => $placement->id, 'work_date' => $date, 'time_in' => $date.' 08:00:00', 'time_out' => $date.' 17:00:00', 'credited_minutes' => 480, 'status' => 'verified', 'verified_by' => $coordinator->id, 'verified_at' => now()]);
        $log('2026-08-05'); // Wednesday
        $log('2026-08-10'); // the next Monday
        $first = JournalEntry::factory()->create(['placement_id' => $placement->id, 'week_starts_on' => '2026-08-03', 'status' => 'approved']);
        $done = fn () => $this->actingAs($coordinator)->getJson('/api/v1/requirement-tracking')->assertOk()->json('data.0.weekly_reports_done_on');
        $unmet = fn () => app(PlacementReadiness::class)->unmetForCompletion($enrollment->fresh());

        $this->assertSame([$type->name], $unmet()); // the second week has no report
        $second = JournalEntry::factory()->create(['placement_id' => $placement->id, 'week_starts_on' => '2026-08-10', 'status' => 'submitted']);
        $this->assertSame([$type->name], $unmet()); // sent, not approved
        $second->forceFill(['status' => 'approved'])->save();
        $this->assertSame([], $unmet());             // the internship can be closed
        $this->assertNull($done());                  // shown as met only after it is finished
        $this->getJson('/api/v1/requirement-tracking')->assertJsonPath('data.0.internship_completed', false);

        $placement->forceFill(['status' => 'completed', 'completed_at' => now(), 'completed_by' => $coordinator->id,
            'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => '2026-08-03'])->save();
        $this->assertSame('2026-08-10', $done());
        $this->getJson('/api/v1/requirement-tracking')->assertJsonPath('data.0.internship_completed', true);
        $this->getJson('/api/v1/requirement-tracking')->assertJsonPath('summary.missing', 0);
        $this->getJson('/api/v1/enrollments/'.$enrollment->id.'/requirements')->assertOk()->assertJsonPath('weekly_reports_done_on', '2026-08-10');

        // A file the student sent is judged on its own.
        RequirementSubmission::factory()->create(['student_enrollment_id' => $enrollment->id, 'program_term_requirement_id' => $requirement->id, 'program_term_id' => $enrollment->program_term_id, 'status' => 'rejected']);
        $this->assertSame([$type->name], $unmet());
        DB::table('requirement_submissions')->where('student_enrollment_id', $enrollment->id)->delete();
        $first->delete();
        $this->assertNull($done());
        $this->getJson('/api/v1/requirement-tracking')->assertJsonPath('summary.missing', 1);
    }

    public function test_a_finished_student_in_a_term_without_a_requirement_list_has_nothing_to_submit(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $enrollment = StudentEnrollment::factory()->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);
        $this->actingAs($coordinator)->getJson('/api/v1/requirement-tracking')->assertOk()->assertJsonPath('student_counts.missing', 1);

        Placement::factory()->create(['student_enrollment_id' => $enrollment->id])->forceFill(['status' => 'completed', 'completed_at' => now(), 'completed_by' => $coordinator->id,
            'supervisor_id' => User::factory()->withRole(Role::Supervisor)->create()->id, 'starts_on' => '2026-08-03'])->save();
        $this->getJson('/api/v1/requirement-tracking')->assertJsonPath('student_counts.missing', 0)->assertJsonPath('student_counts.complete', 1);
    }
}
