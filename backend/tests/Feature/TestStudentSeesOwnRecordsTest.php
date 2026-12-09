<?php

namespace Tests\Feature;

use App\Models\StudentEnrollment;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

/** A test student signing in sees their own records even with "Include test data" off. */
class TestStudentSeesOwnRecordsTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_test_student_sees_own_enrollment_with_the_switch_off(): void
    {
        $enrollment = StudentEnrollment::factory()->create(['is_synthetic' => true]);
        $user = $enrollment->student->user;
        $user->forceFill(['is_synthetic' => true])->save();
        $this->actingAs($user)->getJson('/api/v1/enrollments')->assertOk()->assertJsonPath('data.0.id', $enrollment->id);
    }
}
