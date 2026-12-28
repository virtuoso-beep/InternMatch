<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\TimeLog;
use App\Models\User;
use App\Notifications\PortalNotification;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

/** Test data stays test data: records and notifications about a test student are never saved as real. */
class TestLabelInheritanceTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_a_test_students_placement_and_attendance_are_test_data(): void
    {
        $enrollment = StudentEnrollment::factory()->create(['is_synthetic' => true]);
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'is_synthetic' => false]);
        $this->assertTrue((bool) $placement->fresh()->is_synthetic);
        $log = TimeLog::create(['placement_id' => $placement->id, 'work_date' => today(), 'time_in' => now()->subHours(4), 'time_out' => now(), 'status' => 'pending']);
        $this->assertTrue((bool) $log->fresh()->is_synthetic);

        $real = Placement::factory()->create(['student_enrollment_id' => StudentEnrollment::factory()->create(['is_synthetic' => false])->id]);
        $this->assertFalse((bool) $real->fresh()->is_synthetic);
    }

    public function test_a_notification_about_test_data_is_hidden_in_real_mode_and_mark_all_read_leaves_it(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->notify(new PortalNotification('Internship progress needs attention', 'About a test placement', [], true));
        $coordinator->notify(new PortalNotification('Real news', 'About a real placement'));
        $this->assertSame(1, $coordinator->notifications()->where('is_synthetic', true)->count());

        $this->actingAs($coordinator)->getJson('/api/v1/notifications')->assertOk()->assertJsonPath('unread_count', 1)->assertJsonPath('data.0.data.title', 'Real news');
        $this->patchJson('/api/v1/notifications/read-all')->assertNoContent();
        $this->assertSame(1, $coordinator->unreadNotifications()->where('is_synthetic', true)->count());
    }
}
