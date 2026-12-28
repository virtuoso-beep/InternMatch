<?php

namespace Tests\Feature;

use App\Enums\Role;
use App\Models\ChatMessage;
use App\Models\Conversation;
use App\Models\Placement;
use App\Models\StudentEnrollment;
use App\Models\User;
use Illuminate\Foundation\Testing\LazilyRefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class ChatTest extends TestCase
{
    use LazilyRefreshDatabase;

    private function fixture(): array
    {
        $enrollment = StudentEnrollment::factory()->create();
        $student = $enrollment->student->user;
        $coordinator = User::factory()->withRole(Role::Coordinator)->create();
        $coordinator->programs()->attach($enrollment->programTerm->program_id);
        $supervisor = User::factory()->withRole(Role::Supervisor)->create();
        $placement = Placement::factory()->create(['student_enrollment_id' => $enrollment->id, 'supervisor_id' => $supervisor->id, 'status' => 'approved', 'starts_on' => today(), 'ends_on' => today()->addMonth()]);
        $supervisor->hostEstablishments()->attach($placement->host_establishment_id);
        $conversation = Conversation::withoutGlobalScope('participant')->where('placement_id', $placement->id)->firstOrFail();

        return [$enrollment, $student, $coordinator, $supervisor, $placement, $conversation];
    }

    public function test_direct_and_group_chats_follow_the_role_rules(): void
    {
        Storage::fake('local');
        [$enrollment, $student, $coordinator, $supervisor] = $this->fixture();
        $dean = User::factory()->withRole(Role::Dean)->create();
        $dean->programs()->attach($enrollment->programTerm->program_id);
        $stranger = StudentEnrollment::factory()->create()->student->user; // another program's student

        // Contacts: the student sees the coordinator and the assigned supervisor, not the dean or other students.
        $ids = array_column($this->actingAs($student)->getJson('/api/v1/chat/contacts')->assertOk()->json('data'), 'id');
        $this->assertEqualsCanonicalizing([$coordinator->id, $supervisor->id], $ids);
        $this->postJson('/api/v1/chat/direct', ['user_id' => $dean->id])->assertForbidden();
        $this->actingAs($dean)->postJson('/api/v1/chat/direct', ['user_id' => $coordinator->id])->assertOk();

        // One-on-one: the same conversation is reused; a reply and a PDF; read receipts.
        $chat = $this->actingAs($student)->postJson('/api/v1/chat/direct', ['user_id' => $coordinator->id])->assertOk()->json('conversation.id');
        $this->assertSame($chat, $this->postJson('/api/v1/chat/direct', ['user_id' => $coordinator->id])->json('conversation.id'));
        $first = $this->postJson("/api/v1/chat/conversations/$chat/messages", ['body' => 'Good morning, Sir', 'client_id' => (string) Str::uuid()])->assertOk()->json('messages.0.id');
        $this->post("/api/v1/chat/conversations/$chat/messages", ['client_id' => (string) Str::uuid(), 'reply_to_id' => $first,
            'file' => UploadedFile::fake()->create('dtr.pdf', 20, 'application/pdf')], ['Accept' => 'application/json'])
            ->assertOk()->assertJsonPath('messages.1.attachment.name', 'dtr.pdf')->assertJsonPath('messages.1.reply_to.id', $first);
        $last = $this->getJson("/api/v1/chat/conversations/$chat")->json('messages.1.id');
        $this->actingAs($coordinator)->postJson("/api/v1/chat/conversations/$chat/read", ['last_message_id' => $last])->assertNoContent();
        $this->actingAs($student)->getJson("/api/v1/chat/conversations/$chat")->assertJsonPath('reads.0.last_message_id', $last);
        $this->get("/api/v1/chat/messages/$last/attachment")->assertOk();
        $this->actingAs($stranger)->get("/api/v1/chat/messages/$last/attachment")->assertNotFound(); // not a member
        $this->getJson("/api/v1/chat/conversations/$chat")->assertNotFound();

        // Group: the coordinator creates it, renames it, makes the dean admin; the dean leaves; changes are recorded.
        $group = $this->actingAs($coordinator)->postJson('/api/v1/chat/groups', ['name' => 'BSA interns', 'member_ids' => [$student->id, $dean->id]])
            ->assertCreated()->assertJsonPath('conversation.title', 'BSA interns')->json('conversation.id');
        $this->patchJson("/api/v1/chat/conversations/$group", ['name' => 'BSA 2026 interns'])->assertOk()->assertJsonPath('conversation.title', 'BSA 2026 interns');
        $this->putJson("/api/v1/chat/conversations/$group/admins/{$dean->id}", ['admin' => true])->assertOk();
        $this->actingAs($student)->patchJson("/api/v1/chat/conversations/$group", ['name' => 'x'])->assertForbidden(); // not an admin
        $this->actingAs($dean)->deleteJson("/api/v1/chat/conversations/$group/members/{$dean->id}")->assertNoContent();
        $this->getJson("/api/v1/chat/conversations/$group")->assertNotFound();
        $this->assertDatabaseHas('audit_logs', ['action' => 'chat.group_created']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'chat.group_left']);
        $this->actingAs($coordinator)->getJson("/api/v1/chat/conversations/$group")->assertJsonFragment(['kind' => 'system', 'body' => $dean->name.' left the group.']);

        // A supervisor cannot be put in a chat with a student who is not their intern.
        $other = StudentEnrollment::factory()->create(['program_term_id' => $enrollment->program_term_id])->student->user;
        $this->postJson('/api/v1/chat/groups', ['name' => 'Mixed', 'member_ids' => [$supervisor->id, $other->id]])->assertUnprocessable();
        // Search finds conversations by name or message.
        $this->getJson('/api/v1/chat/conversations?search=2026 interns')->assertJsonPath('data.0.id', $group);
    }

    public function test_program_chat_rejects_cross_program_reads_messages_and_notifications(): void
    {
        [$itEnrollment, $itStudent, $itCoordinator, $host, $placement, $itChat] = $this->fixture();
        $itEnrollment->programTerm->program->update(['code' => 'BSIT']);
        $csEnrollment = StudentEnrollment::factory()->create();
        $csEnrollment->programTerm->program->update(['code' => 'BSCS']);
        $csCoordinator = User::factory()->withRole(Role::Coordinator)->create();
        $csCoordinator->programs()->attach($csEnrollment->programTerm->program_id);
        $csStudent = $csEnrollment->student->user;
        $csChat = Conversation::withoutGlobalScope('participant')->where('student_enrollment_id', $csEnrollment->id)->whereNull('placement_id')->sole();
        foreach ([[$itStudent, $csChat], [$itCoordinator, $csChat], [$csStudent, $itChat], [$csCoordinator, $itChat]] as [$actor, $chat]) {
            $url = '/api/v1/chat/conversations/'.$chat->id;
            $this->actingAs($actor)->getJson($url)->assertNotFound();
            $this->postJson($url.'/messages', ['body' => 'Cross-program message', 'client_id' => (string) Str::uuid()])->assertNotFound();
        }
        $this->assertSame(0, ChatMessage::count());
        $this->actingAs($itStudent)->postJson('/api/v1/chat/conversations/'.$itChat->id.'/messages', ['body' => 'IT-only message', 'client_id' => (string) Str::uuid()])->assertOk();
        $this->assertSame(1, $itCoordinator->notifications()->count());
        $this->assertSame(0, $csCoordinator->notifications()->count());
        $this->assertSame(0, $csStudent->notifications()->count());
    }

    public function test_scoped_enrollment_and_placement_conversations_are_created_automatically(): void
    {
        [$e, $s, $c, $h, $p, $conversation] = $this->fixture();
        $other = StudentEnrollment::factory()->create();
        $this->actingAs($s)->getJson('/api/v1/chat/conversations')->assertOk()->assertJsonCount(2, 'data');
        $this->actingAs($c)->getJson('/api/v1/chat/conversations')->assertOk()->assertJsonCount(2, 'data');
        $this->actingAs($h)->getJson('/api/v1/chat/conversations')->assertOk()->assertJsonCount(1, 'data');
        $this->actingAs($other->student->user)->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertNotFound();
        $outside = User::factory()->withRole(Role::Coordinator)->create();
        $outside->programs()->attach($other->programTerm->program_id);
        $this->actingAs($outside)->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertNotFound();
        $this->assertSame(0, ChatMessage::count());
        foreach ([Role::Admin, Role::Dean] as $role) {
            $user = User::factory()->withRole($role)->create();
            // Chat flow §6: the dean chats with coordinators (own chats only); the admin has no chat.
            $role === Role::Dean
                ? $this->actingAs($user)->getJson('/api/v1/chat/conversations')->assertOk()->assertJsonCount(0, 'data')
                : $this->actingAs($user)->getJson('/api/v1/chat/conversations')->assertForbidden();
            $this->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertNotFound();
            $this->assertSame(0, Conversation::count());
        }
    }

    public function test_messages_are_persistent_deduplicated_validated_and_notify_only_participants(): void
    {
        [$e, $s, $c, $h, $p, $conversation] = $this->fixture();
        $url = '/api/v1/chat/conversations/'.$conversation->id;
        $data = ['body' => 'When is the next check-in?', 'client_id' => (string) Str::uuid(), 'sender_id' => $c->id];
        $this->actingAs($s)->postJson($url.'/messages', $data)->assertOk()->assertJsonPath('messages.0.sender_id', $s->id);
        $this->postJson($url.'/messages', $data)->assertOk()->assertJsonCount(1, 'messages');
        $this->postJson($url.'/messages', ['body' => '   ', 'client_id' => (string) Str::uuid()])->assertUnprocessable();
        $this->postJson($url.'/messages', ['body' => str_repeat('a', 2001), 'client_id' => (string) Str::uuid()])->assertUnprocessable();
        $this->assertSame(1, $c->notifications()->count());
        $this->assertSame(1, $h->notifications()->count());
        $this->assertSame(0, $s->notifications()->count());
        $this->assertStringNotContainsString($data['body'], json_encode($c->notifications()->first()->data));
        $this->assertStringNotContainsString($data['body'], DB::table('audit_logs')->where('action', 'chat.message_sent')->value('changes'));
        $id = $this->actingAs($c)->getJson($url)->assertOk()->json('messages.0.id');
        $this->getJson('/api/v1/chat/conversations')->assertJsonPath('data.0.unread_count', 1);
        $this->postJson($url.'/read', ['last_message_id' => $id])->assertNoContent();
        $this->getJson('/api/v1/chat/conversations')->assertJsonPath('data.0.unread_count', 0);
        $this->postJson($url.'/read', ['last_message_id' => 999999])->assertUnprocessable();
    }

    public function test_one_bell_notification_per_chat_naming_the_sender_cleared_when_read(): void
    {
        [$e, $s, $c, $h, $p, $conversation] = $this->fixture();
        $url = '/api/v1/chat/conversations/'.$conversation->id;
        $this->actingAs($s)->postJson($url.'/messages', ['body' => 'First', 'client_id' => (string) Str::uuid()])->assertOk();
        $this->postJson($url.'/messages', ['body' => 'Second', 'client_id' => (string) Str::uuid()])->assertOk();
        $this->assertSame(1, $c->unreadNotifications()->count()); // two messages, one notification
        $this->assertSame('New message from '.$s->name, $c->unreadNotifications()->first()->data['title']);

        $id = $this->actingAs($c)->getJson($url)->assertOk()->json('messages.1.id');
        $this->postJson($url.'/read', ['last_message_id' => $id])->assertNoContent();
        $this->assertSame(0, $c->unreadNotifications()->count());
        $this->actingAs($s)->postJson($url.'/messages', ['body' => 'Third', 'client_id' => (string) Str::uuid()])->assertOk();
        $this->assertSame(1, $c->fresh()->unreadNotifications()->count()); // a new one after reading
    }

    public function test_completed_or_expired_placement_is_read_only_for_all_participants_including_supervisor(): void
    {
        [$e, $s, $c, $h, $p, $conversation] = $this->fixture();
        $url = '/api/v1/chat/conversations/'.$conversation->id;
        $this->actingAs($s)->postJson($url.'/messages', ['body' => 'Retained history', 'client_id' => (string) Str::uuid()])->assertOk();
        $p->update(['starts_on' => today()->subMonth(), 'ends_on' => today()->subDay()]);
        foreach ([$s, $c, $h] as $user) {
            $this->actingAs($user)->getJson($url)->assertOk()->assertJsonPath('conversation.writable', false)->assertJsonPath('messages.0.body', 'Retained history');
            $this->postJson($url.'/messages', ['body' => 'No', 'client_id' => (string) Str::uuid()])->assertForbidden();
        }
        $this->actingAs($h)->getJson('/api/v1/chat/conversations')->assertJsonCount(1, 'data');
        $p->update(['ends_on' => today()->addMonth(), 'status' => 'completed', 'completed_at' => now()]);
        $this->actingAs($h)->getJson($url)->assertOk()->assertJsonPath('conversation.writable', false);
        $this->postJson($url.'/messages', ['body' => 'No', 'client_id' => (string) Str::uuid()])->assertForbidden();
        $p->update(['status' => 'cancelled']); // a cancelled placement is not a supervised deployment
        $this->getJson($url)->assertNotFound();
        $p->update(['status' => 'completed']);
        $this->actingAs($c)->getJson($url)->assertJsonPath('conversation.writable', false);
        $c->programs()->detach();
        $this->getJson($url)->assertNotFound();
    }

    public function test_admin_can_disable_chat_but_never_read_content_and_retired_accounts_cannot_authenticate(): void
    {
        [$e, $s, $c, $h, $p, $conversation] = $this->fixture();
        $this->actingAs($s)->putJson('/api/v1/chat/settings', ['enabled' => false])->assertForbidden();
        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin)->putJson('/api/v1/chat/settings', ['enabled' => false])->assertOk()->assertJsonPath('enabled', false);
        $this->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertNotFound();
        $this->actingAs($s)->getJson('/api/v1/chat/conversations')->assertStatus(423);
        $this->actingAs($admin)->putJson('/api/v1/chat/settings', ['enabled' => true])->assertOk();
        $c->delete();
        $this->actingAs($s)->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertJsonPath('conversation.writable', false);
        $this->actingAs($c)->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertNotFound();
    }

    public function test_multiple_coordinators_can_be_assigned_and_participate_in_chat(): void
    {
        [$e, $s, $c, $h, $p, $conversation] = $this->fixture();
        $other = User::factory()->withRole(Role::Coordinator)->create();
        $admin = User::factory()->withRole(Role::Admin)->create();
        $this->actingAs($admin)->putJson('/api/v1/users/'.$other->id.'/programs', ['program_ids' => [$e->programTerm->program_id]])->assertOk();
        $this->actingAs($s)->postJson('/api/v1/chat/conversations/'.$conversation->id.'/messages', ['body' => 'Both coordinators receive this', 'client_id' => (string) Str::uuid()])->assertOk()->assertJsonCount(4, 'conversation.participants');
        $this->assertSame(1, $c->notifications()->count());
        $this->assertSame(1, $other->notifications()->count());
        $this->actingAs($other)->getJson('/api/v1/chat/conversations/'.$conversation->id)->assertOk()->assertJsonPath('conversation.writable', true);
        $dean = User::factory()->withRole(Role::Dean)->create();
        $this->actingAs($admin)->putJson('/api/v1/users/'.$dean->id.'/programs', ['program_ids' => [$e->programTerm->program_id]])->assertOk();
        $this->patchJson('/api/v1/users/'.$dean->id.'/access', ['role' => 'coordinator'])->assertOk();
        $this->assertSame('coordinator', $dean->refresh()->role->value);
    }
}
