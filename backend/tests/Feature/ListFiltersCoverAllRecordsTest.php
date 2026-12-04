<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\HostEstablishment;
use App\Models\Moa;
use App\Models\MonitoringFlag;
use App\Models\Opportunity;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\PortalNotification;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\AcknowledgesPrivacyNotice;
use Tests\TestCase;

/** Internship Progress, Accounts and Audit log: counts, filters and search cover every record, not one page. */
class ListFiltersCoverAllRecordsTest extends TestCase
{
    use AcknowledgesPrivacyNotice;
    use LazilyRefreshDatabase;

    public function test_internship_progress_filters_and_counts_cover_every_placement(): void
    {
        $first = Placement::factory()->create(['status' => 'approved']);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($first->studentEnrollment->programTerm->program_id);
        $placements = collect([$first])->concat(collect(range(1, 32))->map(fn () => Placement::factory()->create([
            'status' => 'approved', 'student_enrollment_id' => StudentEnrollment::factory()->create(['program_term_id' => $first->studentEnrollment->program_term_id])->id,
        ])));
        foreach ($placements->take(3) as $placement) {
            MonitoringFlag::create(['placement_id' => $placement->id, 'code' => 'no_recent_logs', 'severity' => 'warning', 'description' => 'No logs.', 'raised_at' => now()]);
        }

        $this->actingAs($coordinator)->getJson('/api/v1/placements?include=progress')->assertOk()
            ->assertJsonPath('counts.all', 33)->assertJsonPath('counts.attention', 3)->assertJsonPath('counts.no_evaluation', 33)
            ->assertJsonPath('last_page', 2);
        $this->getJson('/api/v1/placements?include=progress&show=attention')->assertJsonPath('total', 3);
        $name = $placements[10]->studentEnrollment->student->user->name;
        $this->getJson('/api/v1/placements?search='.urlencode($name))->assertJsonPath('counts.all', 1);
    }

    public function test_accounts_counts_cover_every_account(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        User::factory()->count(60)->withRole(Role::Student)->create();
        User::factory()->count(3)->withRole(Role::Supervisor)->create(['status' => 'disabled']);

        $response = $this->actingAs($admin)->getJson('/api/v1/users')->assertOk()->assertJsonPath('last_page', 2);
        $this->assertSame(60, $response->json('counts.roles.student'));
        $this->assertSame(3, $response->json('counts.statuses.disabled'));
        $this->getJson('/api/v1/users?status=disabled')->assertJsonPath('total', 3)->assertJsonPath('counts.roles.supervisor', 3);
    }

    public function test_audit_search_action_and_export_cover_every_record(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        $rows = [];
        for ($i = 1; $i <= 70; $i++) {
            $rows[] = ['actor_id' => $admin->id, 'action' => $i <= 55 ? 'requirement.reviewed' : 'placement.approved', 'subject_type' => 'x', 'subject_id' => $i, 'changes' => '{}', 'created_at' => now()];
        }
        DB::table('audit_logs')->insert($rows);
        $before = DB::table('audit_logs')->count();

        $response = $this->actingAs($admin)->getJson('/api/v1/audit-logs')->assertOk();
        $this->assertSame(55, $response->json('actions')['requirement.reviewed']);
        $this->getJson('/api/v1/audit-logs?action=placement.approved')->assertJsonPath('total', 15);
        $this->getJson('/api/v1/audit-logs?search='.urlencode('requirement reviewed'))->assertJsonPath('total', 55);
        $this->assertCount($before, $this->getJson('/api/v1/audit-logs?export=1')->json('data'));
    }

    public function test_opportunities_hosts_and_agreements_count_every_record(): void
    {
        $admin = User::factory()->withRole(Role::Admin)->create();
        $hosts = HostEstablishment::factory()->count(55)->create(['latitude' => null, 'longitude' => null]);
        $hosts->take(5)->each(fn ($h) => $h->update(['latitude' => 7.4, 'longitude' => 125.8]));
        Opportunity::factory()->count(3)->create(['host_establishment_id' => $hosts[0]->id, 'status' => 'draft']);
        Moa::factory()->count(2)->create(['host_establishment_id' => $hosts[1]->id, 'status' => 'active', 'effective_on' => today()->subYear(), 'expires_on' => today()->subDay()]);

        $this->actingAs($admin)->getJson('/api/v1/hosts')->assertOk()->assertJsonPath('counts.recorded', 5)->assertJsonPath('last_page', 2);
        $this->getJson('/api/v1/hosts?location=recorded')->assertJsonPath('total', 5);
        $this->assertGreaterThanOrEqual(3, $this->getJson('/api/v1/opportunities')->json('counts.draft'));
        $this->getJson('/api/v1/opportunities?status=draft')->assertOk();
        $moas = $this->getJson('/api/v1/moas')->assertOk();
        $this->assertSame(2, $moas->json('counts.expired'));
        $this->getJson('/api/v1/moas?status=expired')->assertJsonPath('total', 2);
    }

    public function test_notification_search_type_and_counts_cover_the_whole_inbox(): void
    {
        $user = User::factory()->withRole(Role::Coordinator)->create();
        for ($i = 1; $i <= 35; $i++) {
            $user->notify(new PortalNotification('Requirement status updated', 'Resume: approved.'));
        }
        $user->notify(new PortalNotification('New message', 'Hello', ['conversation_id' => 7]));
        $user->unreadNotifications()->take(5)->get()->each->markAsRead();

        $this->actingAs($user)->getJson('/api/v1/notifications')->assertOk()
            ->assertJsonPath('counts', ['all' => 36, 'unread' => 31, 'read' => 5])->assertJsonPath('last_page', 2);
        $this->getJson('/api/v1/notifications?search=Resume')->assertJsonPath('counts.all', 35);
        $this->getJson('/api/v1/notifications?type=messages')->assertJsonPath('counts.all', 1);
    }
}
