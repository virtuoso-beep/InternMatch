<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\Competency;
use App\Models\HostEstablishment;
use App\Models\Placement;
use App\Models\Program;
use App\Models\User;
use App\Notifications\AccountActivationLink;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

class HostOpportunityTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function setupHost(): array
    {
        $host = HostEstablishment::factory()->create();
        $user = User::factory()->withRole(Role::Supervisor)->create();
        $user->hostEstablishments()->attach($host);
        $program = Program::factory()->create();
        $term = AcademicTerm::factory()->create();
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $host->id, 'program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => 3]);
        $this->actingAs($user);

        return [$host, $program, $term, $user];
    }

    public function test_supervisor_updates_only_assigned_host_profile_and_valid_coordinates(): void
    {
        [$host] = $this->setupHost();
        $other = HostEstablishment::factory()->create();
        $this->getJson('/api/v1/hosts')->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $host->id);
        $this->patchJson('/api/v1/hosts/'.$host->id, ['name' => 'Updated host', 'latitude' => 7.44, 'longitude' => 125.80])->assertOk();
        $this->assertDatabaseHas('host_establishments', ['id' => $host->id, 'name' => 'Updated host']);
        $this->patchJson('/api/v1/hosts/'.$other->id, ['name' => 'Forbidden'])->assertNotFound();
        $this->patchJson('/api/v1/hosts/'.$host->id, ['latitude' => 91, 'longitude' => 125])->assertUnprocessable();
        $this->patchJson('/api/v1/hosts/'.$host->id, ['is_active' => false])->assertForbidden();
    }

    public function test_opportunity_persists_program_capacities_and_competencies(): void
    {
        [$host, $program, $term] = $this->setupHost();
        $competency = Competency::factory()->create();
        $program->competencies()->attach($competency); // on this program's list
        $payload = ['host_establishment_id' => $host->id, 'academic_term_id' => $term->id,
            'title' => 'Systems support intern', 'description' => 'Assist the IT department', 'tasks' => 'Maintain systems and document issues',
            'status' => 'published', 'programs' => [['program_id' => $program->id, 'capacity' => 2]], 'competency_ids' => [$competency->id]];
        $response = $this->postJson('/api/v1/opportunities', $payload)->assertCreated();
        $id = $response->json('data.id');
        $this->assertDatabaseHas('opportunity_program', ['opportunity_id' => $id, 'program_id' => $program->id, 'capacity' => 2]);
        $this->assertDatabaseHas('opportunity_competency', ['opportunity_id' => $id, 'competency_id' => $competency->id]);
        $this->getJson('/api/v1/opportunities')->assertJsonPath('data.0.title', 'Systems support intern');
        $payload['programs'][0]['capacity'] = 4;
        $this->putJson('/api/v1/opportunities/'.$id, $payload)->assertUnprocessable();
        $this->assertDatabaseHas('opportunity_program', ['opportunity_id' => $id, 'program_id' => $program->id, 'capacity' => 2]);
        $payload['programs'][0]['capacity'] = 1;
        $payload['capacity'] = 100;
        $this->putJson('/api/v1/opportunities/'.$id, $payload)->assertUnprocessable();
    }

    public function test_opportunity_schedule_is_saved_in_week_order_checked_and_kept_when_not_sent(): void
    {
        [$host, $program, $term] = $this->setupHost();
        $payload = ['host_establishment_id' => $host->id, 'academic_term_id' => $term->id, 'title' => 'Front desk intern', 'description' => 'Assist clients',
            'tasks' => 'Receive documents', 'status' => 'published', 'programs' => [['program_id' => $program->id, 'capacity' => 1]], 'competency_ids' => []];
        // Without a schedule it is still valid.
        $id = $this->postJson('/api/v1/opportunities', $payload)->assertCreated()->assertJsonPath('data.work_days', null)->json('data.id');
        $url = '/api/v1/opportunities/'.$id;
        $schedule = ['work_days' => ['fri', 'mon', 'wed'], 'daily_start' => '08:00', 'daily_end' => '17:00'];
        $this->putJson($url, $payload + $schedule)->assertOk()->assertJsonPath('data.work_days', ['mon', 'wed', 'fri']);
        $this->assertDatabaseHas('opportunities', ['id' => $id, 'daily_start' => '08:00:00', 'daily_end' => '17:00:00']);

        $this->putJson($url, $payload + ['work_days' => ['someday']])->assertUnprocessable()->assertJsonValidationErrors('work_days.0');
        $this->putJson($url, $payload + ['daily_start' => '08:00', 'daily_end' => null])->assertUnprocessable()->assertJsonValidationErrors('daily_end');
        $this->putJson($url, $payload + ['daily_end' => '17:00'])->assertUnprocessable()->assertJsonValidationErrors('daily_start');
        $this->putJson($url, $payload + ['daily_start' => '08:00', 'daily_end' => '08:00'])->assertUnprocessable()->assertJsonValidationErrors('daily_end');

        // A save that does not mention the schedule keeps it; an empty one clears it. A night duty may end the next day.
        $this->putJson($url, $payload)->assertOk()->assertJsonPath('data.work_days', ['mon', 'wed', 'fri']);
        $this->putJson($url, $payload + ['daily_start' => '22:00', 'daily_end' => '06:00'])->assertOk();
        $this->putJson($url, $payload + ['work_days' => [], 'daily_start' => null, 'daily_end' => null])->assertOk()->assertJsonPath('data.work_days', null);
        $this->assertDatabaseHas('opportunities', ['id' => $id, 'daily_start' => null, 'daily_end' => null]);
    }

    public function test_a_coordinator_sees_and_sets_only_their_own_programs_competencies(): void
    {
        [$host, $crim, $term] = $this->setupHost();
        $it = Program::factory()->create();
        $crimSkill = Competency::factory()->create(['name' => 'Crime scene documentation']);
        $itSkill = Competency::factory()->create(['name' => 'Network troubleshooting']);
        $crim->competencies()->attach($crimSkill);
        $it->competencies()->attach($itSkill);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($crim);
        $this->actingAs($coordinator);

        $names = collect($this->getJson('/api/v1/placement-reference')->assertOk()->json('competencies'))->pluck('name');
        $this->assertContains('Crime scene documentation', $names);
        $this->assertNotContains('Network troubleshooting', $names);

        $payload = ['host_establishment_id' => $host->id, 'academic_term_id' => $term->id, 'title' => 'Investigation aide', 'description' => 'Assist investigators',
            'tasks' => 'Document scenes', 'status' => 'draft', 'programs' => [['program_id' => $crim->id, 'capacity' => 1]], 'competency_ids' => [$itSkill->id]];
        $this->postJson('/api/v1/opportunities', $payload)->assertUnprocessable()->assertJsonValidationErrors('competency_ids');
        $payload['competency_ids'] = [$crimSkill->id];
        $this->postJson('/api/v1/opportunities', $payload)->assertCreated();
    }

    public function test_coordinator_adds_a_supervisor_by_name_and_email_from_the_company_page(): void
    {
        Notification::fake();
        [$host, $program] = $this->setupHost();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        $this->actingAs($coordinator);

        // A new supervisor gets a one-time setup link by e-mail. The link is not sent back to the coordinator's screen,
        // no password is shown, and the link does not expire.
        $sv = "/api/v1/hosts/{$host->id}/supervisors";
        $this->postJson($sv, ['name' => 'Maria Santos', 'email' => 'Maria.Santos@Example.test'])
            ->assertCreated()->assertJsonPath('new_account', true)->assertJsonPath('link_made', true)->assertJsonPath('emailed', true)->assertJsonPath('setup_token', null);
        $maria = User::where('email', 'maria.santos@example.test')->sole();
        $token = $this->mailedToken($maria);
        $this->assertSame(Role::Supervisor, $maria->role);
        $this->assertSame('pending', $maria->status->value);
        $this->assertTrue($host->supervisors()->whereKey($maria->id)->exists());
        $this->assertDatabaseHas('account_activations', ['user_id' => $maria->id, 'token_hash' => hash('sha256', $token), 'delivery' => 'hand']);
        Notification::assertSentTo($maria, AccountActivationLink::class, function (AccountActivationLink $mail) use ($maria, $token) {
            $text = implode(' ', $mail->toMail($maria)->introLines).' '.$mail->toMail($maria)->actionUrl;

            return str_contains($text, $token) && ! str_contains($text, 'expires');
        });
        $this->assertStringNotContainsString($token, DB::table('audit_logs')->get()->toJson());
        $this->getJson($sv)->assertOk()->assertJsonFragment(['name' => 'Maria Santos', 'activation' => 'link_sent']);

        // Lost: a new link replaces it. Edit of someone not set up yet also gives a new link automatically.
        $this->postJson("{$sv}/{$maria->id}/setup-link")->assertOk()->assertJsonPath('data.emailed', true)->assertJsonPath('data.setup_token', null);
        $again = $this->mailedToken($maria);
        $this->getJson('/api/v1/activation/'.$token)->assertStatus(410);
        $this->patchJson("{$sv}/{$maria->id}", ['name' => 'Maria Santos', 'email' => 'maria.santos@example.test'])->assertOk()->assertJsonPath('link_made', true)->assertJsonPath('setup_token', null);
        $this->getJson('/api/v1/activation/'.$again)->assertStatus(410);

        // Has their own password: Edit makes a link only when ticked, and their password keeps working meanwhile.
        $maria->forceFill(['status' => 'active', 'password' => 'Own-Pass-2026!x', 'must_change_password' => false])->save();
        $this->patchJson("{$sv}/{$maria->id}", ['name' => 'Maria Santos', 'email' => 'maria.santos@example.test'])->assertOk()->assertJsonPath('link_made', false);
        $this->patchJson("{$sv}/{$maria->id}", ['name' => 'Maria Santos', 'email' => 'maria.santos@example.test', 'new_link' => true])->assertOk()->assertJsonPath('link_made', true)->assertJsonPath('emailed', true);
        $this->assertTrue(Hash::check('Own-Pass-2026!x', $maria->fresh()->password));
        $maria->forceFill(['status' => 'disabled'])->save();
        $this->postJson("{$sv}/{$maria->id}/setup-link")->assertUnprocessable();
        $maria->forceFill(['status' => 'active'])->save();
        $this->postJson("/api/v1/hosts/{$host->id}/supervisors", ['name' => 'Maria Santos', 'email' => 'maria.santos@example.test'])->assertUnprocessable(); // already here

        // An e-mail of another kind of account is refused; a supervisor of another company is only linked.
        $this->postJson("/api/v1/hosts/{$host->id}/supervisors", ['name' => 'X', 'email' => $coordinator->email])->assertUnprocessable();
        $other = HostEstablishment::factory()->create();
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $other->id, 'program_id' => $program->id, 'academic_term_id' => AcademicTerm::factory()->create()->id, 'capacity' => 1]);
        $this->postJson("/api/v1/hosts/{$other->id}/supervisors", ['name' => 'Maria Santos', 'email' => 'maria.santos@example.test'])->assertCreated()->assertJsonPath('new_account', false);
        $this->assertSame(1, User::where('email', 'maria.santos@example.test')->count());

        // Removed from a company: the account stays. Not possible while supervising interns there.
        $this->deleteJson("/api/v1/hosts/{$other->id}/supervisors/{$maria->id}")->assertNoContent();
        $this->assertNotNull($maria->fresh());
        $placement = Placement::factory()->create(['supervisor_id' => $maria->id, 'status' => 'approved']);
        $busy = $placement->host_establishment_id;
        DB::table('host_establishment_user')->insert(['host_establishment_id' => $busy, 'user_id' => $maria->id]);
        DB::table('host_program_capacity')->insert(['host_establishment_id' => $busy, 'program_id' => $program->id, 'academic_term_id' => AcademicTerm::factory()->create()->id, 'capacity' => 1]);
        $this->deleteJson("/api/v1/hosts/{$busy}/supervisors/{$maria->id}")->assertUnprocessable();

        // Students cannot do this.
        $this->actingAs(User::factory()->withRole(Role::Student)->create())->postJson("/api/v1/hosts/{$host->id}/supervisors", ['name' => 'Y', 'email' => 'y@example.test'])->assertForbidden();
    }

    public function test_a_supervisor_setup_link_never_expires_and_works_once(): void
    {
        Notification::fake();
        [$host, $program] = $this->setupHost();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        $this->actingAs($coordinator)->postJson("/api/v1/hosts/{$host->id}/supervisors", ['name' => 'Maria Santos', 'email' => 'maria@example.test'])->assertCreated();
        $token = $this->mailedToken(User::where('email', 'maria@example.test')->sole());
        $this->app['auth']->forgetGuards();

        $this->travel(5)->years();
        $this->getJson('/api/v1/activation/'.$token)->assertOk();
        $this->postJson('/api/v1/activation', ['token' => $token, 'password' => 'My-Own-Pass-2026!', 'password_confirmation' => 'My-Own-Pass-2026!'])->assertOk();
        $maria = User::where('email', 'maria@example.test')->sole();
        $this->assertSame('active', $maria->status->value);
        $this->assertNull($maria->email_verified_at); // a supervisor link may have been copied, so it does not prove the e-mail
        $this->postJson('/api/v1/login', ['email' => 'maria@example.test', 'password' => 'My-Own-Pass-2026!'])->assertOk()->assertJsonPath('data.must_change_password', false);
        $this->postJson('/api/v1/activation', ['token' => $token, 'password' => 'Other-Pass-2026!', 'password_confirmation' => 'Other-Pass-2026!'])->assertStatus(410); // once only
    }

    public function test_when_the_email_fails_the_coordinator_gets_the_link_to_copy(): void
    {
        config(['mail.default' => 'broken', 'mail.mailers.broken' => ['transport' => 'smtp', 'host' => '127.0.0.1', 'port' => 1, 'timeout' => 1]]);
        [$host, $program] = $this->setupHost();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        $token = $this->actingAs($coordinator)->postJson("/api/v1/hosts/{$host->id}/supervisors", ['name' => 'Maria Santos', 'email' => 'maria@example.test'])
            ->assertCreated()->assertJsonPath('link_made', true)->assertJsonPath('emailed', false)->json('setup_token');
        $this->assertSame(64, strlen($token));
        $this->getJson('/api/v1/activation/'.$token)->assertOk();
    }

    /** The token inside the latest activation e-mail sent to this person. */
    private function mailedToken(User $user): string
    {
        $url = Notification::sent($user, AccountActivationLink::class)->last()->toMail($user)->actionUrl;
        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);

        return $query['token'];
    }

    public function test_coordinator_cannot_manage_capacity_of_another_program_at_a_shared_host(): void
    {
        [$host, $program, $term] = $this->setupHost();
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($program);
        $other = Program::factory()->create();
        $this->actingAs($coordinator)->putJson('/api/v1/hosts/'.$host->id.'/capacities', ['capacities' => [
            ['program_id' => $other->id, 'academic_term_id' => $term->id, 'capacity' => 9],
        ]])->assertForbidden();
        $this->getJson('/api/v1/hosts/'.$host->id.'/capacities')->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_host_capacity_cannot_fall_below_recorded_interns(): void
    {
        $placement = Placement::factory()->create();
        $user = User::factory()->withRole(Role::Supervisor)->create();
        $user->hostEstablishments()->attach($placement->host_establishment_id);
        $this->actingAs($user)->putJson('/api/v1/hosts/'.$placement->host_establishment_id.'/capacities', ['capacities' => [
            ['program_id' => $placement->studentEnrollment->programTerm->program_id, 'academic_term_id' => $placement->studentEnrollment->programTerm->academic_term_id, 'capacity' => 0],
        ]])->assertUnprocessable();
        $this->assertDatabaseCount('host_program_capacity', 0);
    }

    public function test_coordinator_can_create_host_only_for_assigned_programs(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $program = Program::factory()->create();
        $term = AcademicTerm::factory()->create();
        $coordinator->programs()->attach($program);
        $payload = ['code' => 'GOV-ICT', 'name' => 'Municipal ICT office', 'address' => 'City hall', 'city' => 'Tagum',
            'capacities' => [['program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => 2]]];
        $this->actingAs($coordinator)->postJson('/api/v1/hosts', $payload)->assertCreated();
        $this->getJson('/api/v1/hosts')->assertJsonCount(1, 'data');
        $payload['code'] = 'OTHER';
        $payload['capacities'][0]['program_id'] = Program::factory()->create()->id;
        $this->postJson('/api/v1/hosts', $payload)->assertForbidden();
        $this->assertDatabaseCount('host_establishments', 1);
    }
}
