<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\AcademicTerm;
use App\Models\HostEstablishment;
use App\Models\Program;
use App\Models\User;
use App\Models\UserProfile;
use App\Support\PhoneNumber;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Tests\TestCase;

/**
 * One Philippine phone number rule for the whole system: formatting may be tidied (+63 becomes 0),
 * digits are never added, removed or changed, the leading 0 is kept, a personal number belongs to one
 * account, and company numbers may be a landline and may be shared.
 */
class PhoneNumberRulesTest extends TestCase
{
    use LazilyRefreshDatabase;

    public function test_only_formatting_is_tidied_and_digits_are_never_changed(): void
    {
        $this->assertSame('09171234567', PhoneNumber::normalize('+63 917 123 4567'));
        $this->assertSame('09171234567', PhoneNumber::normalize('(0917) 123-4567'));
        $this->assertSame('0846551234', PhoneNumber::normalize('+63 84 655 1234'));
        $this->assertSame('0281234567', PhoneNumber::normalize('(02) 8123-4567'));
        // No digit is added: a number missing its first 0 stays as typed and is rejected.
        $this->assertSame('9171234567', PhoneNumber::normalize('917 123 4567'));
        $this->assertFalse(PhoneNumber::isMobile(PhoneNumber::normalize('917 123 4567')));
        // Letters are kept so validation reports them instead of quietly dropping them.
        $this->assertSame('0917abc4567', PhoneNumber::normalize('0917abc4567'));
        $this->assertNull(PhoneNumber::normalize('   '));
        $this->assertSame('0917 123 4567', PhoneNumber::display('09171234567'));
        $this->assertSame('02 8123 4567', PhoneNumber::display('0281234567'));
        $this->assertSame('084 655 1234', PhoneNumber::display('0846551234'));
    }

    public function test_a_personal_number_belongs_to_one_account(): void
    {
        UserProfile::factory()->create(['contact_number' => '09171234567']);
        $student = User::factory()->withRole(Role::Student)->create();

        $this->actingAs($student)->patchJson('/api/v1/profile', ['contact_number' => '+63 917 123 4567'])
            ->assertUnprocessable()->assertJsonValidationErrors(['contact_number' => 'already used by another account']);

        // Saving your own number again is fine, and the leading 0 is stored.
        $this->patchJson('/api/v1/profile', ['contact_number' => '0918 765 4321'])->assertOk()
            ->assertJsonPath('data.contact_number', '09187654321');
        $this->patchJson('/api/v1/profile', ['contact_number' => '09187654321'])->assertOk();
        $this->assertDatabaseHas('user_profiles', ['user_id' => $student->id, 'contact_number' => '09187654321']);
    }

    public function test_changing_a_number_is_recorded_without_the_number_itself(): void
    {
        $student = User::factory()->withRole(Role::Student)->create();
        $this->actingAs($student)->patchJson('/api/v1/profile', ['contact_number' => '09171234567'])->assertOk();
        $this->patchJson('/api/v1/profile', ['contact_number' => '09187654321'])->assertOk();

        $logs = \DB::table('audit_logs')->where('action', 'profile.contact_number_changed')->get();
        $this->assertCount(2, $logs);
        $this->assertStringNotContainsString('0918', (string) $logs->last()->changes);
    }

    public function test_company_numbers_accept_landlines_and_may_be_shared(): void
    {
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $program = Program::factory()->create();
        $term = AcademicTerm::factory()->create();
        $coordinator->programs()->attach($program);
        $payload = fn (string $code, string $number) => ['code' => $code, 'name' => "Office {$code}", 'address' => 'City hall', 'city' => 'Tagum',
            'contact_number' => $number, 'capacities' => [['program_id' => $program->id, 'academic_term_id' => $term->id, 'capacity' => 2]]];

        $this->actingAs($coordinator)->postJson('/api/v1/hosts', $payload('A', '(084) 655-1234'))->assertCreated();
        $this->assertDatabaseHas('host_establishments', ['code' => 'A', 'contact_number' => '0846551234']);
        $this->postJson('/api/v1/hosts', $payload('B', '084 655 1234'))->assertCreated();
        $this->postJson('/api/v1/hosts', $payload('C', '655 1234'))->assertUnprocessable()
            ->assertJsonValidationErrors(['contact_number' => 'landline with its area code']);
    }

    public function test_the_live_check_reports_validity_and_duplicates(): void
    {
        UserProfile::factory()->create(['contact_number' => '09171234567']);
        $host = HostEstablishment::factory()->create(['contact_number' => '0846551234']);
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $this->actingAs($coordinator);

        $this->getJson('/api/v1/phone-numbers/check?for=profile&number='.urlencode('+63 917 123 4567'))->assertOk()
            ->assertJson(['valid' => true, 'number' => '09171234567', 'display' => '0917 123 4567', 'duplicate' => true, 'blocking' => true])
            // Never says whose number it is.
            ->assertJsonMissing(['name' => $host->name]);
        $this->getJson('/api/v1/phone-numbers/check?for=profile&number=0917123456')->assertOk()
            ->assertJson(['valid' => false, 'number' => null]);
        $this->getJson('/api/v1/phone-numbers/check?for=host&number=084+655+1234')->assertOk()
            ->assertJson(['valid' => true, 'duplicate' => true, 'blocking' => false]);
        $this->getJson("/api/v1/phone-numbers/check?for=host&number=0846551234&host_id={$host->id}")->assertOk()
            ->assertJson(['duplicate' => false]);
    }

    public function test_a_place_proposal_phone_follows_the_company_rule(): void
    {
        $this->assertTrue(PhoneNumber::isLandline(PhoneNumber::normalize('084 123 4567')));
        $this->assertFalse(PhoneNumber::isLandline(PhoneNumber::normalize('123 4567')));
    }
}
