<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Models\ChatMessage;
use App\Models\Conversation;
use App\Models\Document;
use App\Models\Placement;
use App\Models\Program;
use App\Models\StudentEnrollment;
use App\Models\User;
use App\Notifications\ChatMessageNotification;
use App\Services\Audit;
use App\Services\ChatAccess;
use App\Services\ChatDirectory;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Chat: the internship conversations (student, coordinators, supervisor; created by the system) plus one-on-one and
 * group conversations people start themselves (InternMatch chat flow). Text, images and PDFs, replies, read receipts,
 * search. Who may talk to whom: ChatDirectory. Membership changes are recorded in the audit log and shown in the chat.
 */
class ChatController extends Controller
{
    private function eligible(Request $request): void
    {
        abort_unless(in_array($request->user()->role, ChatDirectory::ROLES, true), 403);
        abort_unless(ChatAccess::enabled(), 423, 'Chat is currently disabled by the administrator.');
    }

    public function settings(Request $request)
    {
        return response()->json(['enabled' => ChatAccess::enabled()], headers: ['Cache-Control' => 'no-store']);
    }

    public function updateSettings(Request $request)
    {
        abort_unless($request->user()->hasPermission(Permission::ManageSystem), 403);
        $data = $request->validate(['enabled' => ['required', 'boolean']]);
        DB::transaction(function () use ($data, $request) {
            $before = DB::table('chat_settings')->where('id', 1)->lockForUpdate()->first();
            DB::table('chat_settings')->where('id', 1)->update(['enabled' => $data['enabled'], 'updated_at' => now()]);
            Audit::record($request->user(), 'chat.availability_updated', $request->user(), ['before' => (bool) $before->enabled, 'after' => $data['enabled']]);
        });

        return $this->settings($request);
    }

    public function index(Request $request)
    {
        $this->eligible($request);
        $user = $request->user();
        $data = $request->validate(['search' => ['nullable', 'string', 'max:100'], 'show' => ['nullable', 'in:all,unread,groups,direct,internship']]);
        $search = trim($data['search'] ?? '');
        $page = Conversation::with(['enrollment.student.user', 'enrollment.programTerm.program.coordinators', 'placement.hostEstablishment', 'placement.supervisor'])
            ->withCount(['messages as unread_count' => fn ($q) => $q->where('sender_id', '!=', $user->id)->whereRaw('chat_messages.id > COALESCE((SELECT last_message_id FROM conversation_reads WHERE conversation_reads.conversation_id = chat_messages.conversation_id AND user_id = ?), 0)', [$user->id])])
            ->when($search !== '', fn ($q) => $q->where(fn ($w) => $w
                ->where('conversations.name', 'like', "%{$search}%")
                ->orWhereHas('messages', fn ($m) => $m->where('body', 'like', "%{$search}%"))
                ->orWhereIn('conversations.id', DB::table('conversation_members')->join('users', 'users.id', '=', 'conversation_members.user_id')->whereNull('left_at')->where('users.name', 'like', "%{$search}%")->select('conversation_id'))
                ->orWhereHas('enrollment.student.user', fn ($u) => $u->where('name', 'like', "%{$search}%"))))
            ->when(SyntheticData::excluded($request), fn ($q) => $q->where('conversations.is_synthetic', false)
                ->where(fn ($w) => $w->whereNull('conversations.student_enrollment_id')->orWhereHas('enrollment', fn ($e) => $e->where('student_enrollments.is_synthetic', false))))
            // In Test data, chats about students are only those of test students.
            ->when(SyntheticData::testView($request), fn ($q) => $q->where(fn ($w) => $w->whereNull('conversations.student_enrollment_id')
                ->orWhereHas('enrollment', fn ($e) => $e->where('student_enrollments.is_synthetic', true))))
            ->when(($data['show'] ?? 'all') === 'groups', fn ($q) => $q->where('conversations.type', 'group'))
            ->when(($data['show'] ?? 'all') === 'direct', fn ($q) => $q->where('conversations.type', 'direct'))
            ->when(($data['show'] ?? 'all') === 'internship', fn ($q) => $q->where('conversations.type', 'internship'))
            ->when(($data['show'] ?? 'all') === 'unread', fn ($q) => $q->having('unread_count', '>', 0))
            ->orderByDesc('updated_at')->orderByDesc('id')->paginate(30);
        $enabled = ChatAccess::enabled();
        $last = ChatMessage::whereIn('id', ChatMessage::whereIn('conversation_id', $page->getCollection()->pluck('id'))->selectRaw('MAX(id)')->groupBy('conversation_id'))
            ->with('sender:id,name')->get()->keyBy('conversation_id');
        $page->getCollection()->transform(fn ($c) => $this->summary($c, $enabled, $user) + ['unread_count' => $c->unread_count, 'last_message' => $this->preview($last->get($c->id))]);

        return response()->json($page, headers: ['Cache-Control' => 'no-store']);
    }

    private function preview(?ChatMessage $m): ?array
    {
        return $m ? ['sender' => $m->sender?->name, 'sender_id' => $m->sender_id, 'body' => $m->kind === 'text' && $m->body === '' && $m->document_id ? 'Sent an attachment' : Str::limit($m->body, 80), 'kind' => $m->kind, 'created_at' => $m->created_at] : null;
    }

    private function summary(Conversation $conversation, ?bool $enabled = null, ?User $viewer = null): array
    {
        $people = array_map(fn ($u) => ['id' => $u->id, 'name' => $u->name, 'role' => $u->role->value], ChatAccess::participants($conversation));
        if ($conversation->type !== 'internship') {
            $members = DB::table('conversation_members')->where('conversation_id', $conversation->id)->whereNull('left_at')->pluck('is_admin', 'user_id');
            $others = array_values(array_filter($people, fn ($p) => $p['id'] !== $viewer?->id));

            return ['id' => $conversation->id, 'type' => $conversation->type,
                'title' => $conversation->type === 'group' ? $conversation->name : ($others[0]['name'] ?? 'Conversation'),
                'name' => $conversation->name, 'writable' => ChatAccess::writable($conversation, $enabled),
                'is_admin' => (bool) ($members[$viewer?->id ?? 0] ?? false),
                'participants' => array_map(fn ($p) => $p + ['is_admin' => (bool) ($members[$p['id']] ?? false)], $people),
                'updated_at' => $conversation->updated_at];
        }

        return ['id' => $conversation->id, 'type' => 'internship', 'kind' => $conversation->placement_id ? 'placement' : 'coordinator',
            'title' => ($conversation->enrollment->student->user?->name ?? 'Former student').($conversation->placement?->hostEstablishment ? ' · '.$conversation->placement->hostEstablishment->name : ''),
            'student' => $conversation->enrollment->student->user?->name ?? 'Former student',
            'program' => $conversation->enrollment->programTerm->program->code,
            'host' => $conversation->placement?->hostEstablishment?->name,
            'enrollment_id' => $conversation->student_enrollment_id, 'placement_id' => $conversation->placement_id,
            'writable' => ChatAccess::writable($conversation, $enabled),
            'coordinator_available' => ChatAccess::coordinators($conversation->enrollment)->isNotEmpty(),
            'is_admin' => false, 'participants' => $people, 'updated_at' => $conversation->updated_at];
    }

    public function show(Request $request, Conversation $conversation)
    {
        $this->eligible($request);
        Gate::authorize('view', $conversation);
        $data = $request->validate(['before' => ['nullable', 'integer', 'min:1']]);
        $messages = $conversation->messages()->with(['sender:id,name', 'replyTo.sender:id,name', 'document'])
            ->when($data['before'] ?? null, fn ($q, $id) => $q->where('id', '<', $id))->orderByDesc('id')->limit(51)->get();
        $more = $messages->count() > 50;
        // Read receipts: how far each other participant has read.
        $reads = DB::table('conversation_reads')->join('users', 'users.id', '=', 'conversation_reads.user_id')
            ->where('conversation_id', $conversation->id)->where('user_id', '!=', $request->user()->id)
            ->get(['user_id', 'users.name', 'last_message_id']);

        return response()->json(['conversation' => $this->summary($conversation, null, $request->user()), 'has_older' => $more,
            'reads' => $reads->map(fn ($r) => ['user_id' => $r->user_id, 'name' => $r->name, 'last_message_id' => (int) $r->last_message_id])->values(),
            'messages' => $messages->take(50)->reverse()->values()->map(fn ($m) => [
                'id' => $m->id, 'sender_id' => $m->sender_id, 'sender' => $m->sender?->name ?? 'Former participant', 'body' => $m->body,
                'kind' => $m->kind, 'created_at' => $m->created_at,
                'reply_to' => $m->replyTo ? ['id' => $m->replyTo->id, 'sender' => $m->replyTo->sender?->name, 'body' => Str::limit($m->replyTo->body ?: 'Attachment', 120)] : null,
                'attachment' => $m->document ? ['name' => $m->document->original_name, 'mime' => $m->document->mime_type, 'size' => $m->document->size_bytes] : null,
            ])], headers: ['Cache-Control' => 'no-store']);
    }

    public function send(Request $request, Conversation $conversation)
    {
        $this->eligible($request);
        Gate::authorize('send', $conversation);
        $data = $request->validate([
            'body' => ['nullable', 'string', 'max:2000', 'required_without:file'], 'client_id' => ['required', 'uuid'],
            'reply_to_id' => ['nullable', 'integer'], 'file' => ['nullable', 'file', 'mimes:jpg,jpeg,png,pdf', 'max:10240'],
        ]);
        $body = trim((string) ($data['body'] ?? ''));
        if ($body === '' && ! $request->hasFile('file')) {
            throw ValidationException::withMessages(['body' => 'Type a message or attach a file.']);
        }
        if (! empty($data['reply_to_id'])) {
            abort_unless($conversation->messages()->whereKey($data['reply_to_id'])->exists(), 422, 'You can only reply to a message of this conversation.');
        }
        $path = $request->hasFile('file') ? $request->file('file')->store('chat', 'local') : null;
        try {
            DB::transaction(function () use ($request, $conversation, $data, $body, $path) {
                if ($conversation->type === 'internship') {
                    // Serialize messages and recheck current assignment and placement status before writing.
                    Program::whereKey($conversation->enrollment->programTerm->program_id)->lockForUpdate()->firstOrFail();
                    StudentEnrollment::whereKey($conversation->student_enrollment_id)->lockForUpdate()->firstOrFail();
                    if ($conversation->placement_id) {
                        Placement::whereKey($conversation->placement_id)->lockForUpdate()->firstOrFail();
                    }
                }
                $request->user()->refresh();
                $locked = Conversation::whereKey($conversation->id)->lockForUpdate()->firstOrFail();
                Gate::authorize('send', $locked);
                $existing = ChatMessage::where('sender_id', $request->user()->id)->where('client_id', $data['client_id'])->first();
                if ($existing) {
                    abort_unless($existing->conversation_id === $locked->id, 409);

                    return;
                }
                $documentId = null;
                if ($path) {
                    $file = $request->file('file');
                    $documentId = Document::create(['uploaded_by' => $request->user()->id, 'disk' => 'local', 'path' => $path, 'original_name' => $file->getClientOriginalName(),
                        'mime_type' => $file->getMimeType(), 'size_bytes' => $file->getSize(), 'sha256' => hash_file('sha256', $file->getRealPath())])->id;
                }
                $message = $locked->messages()->create(['sender_id' => $request->user()->id, 'body' => $body, 'client_id' => $data['client_id'],
                    'kind' => 'text', 'reply_to_id' => $data['reply_to_id'] ?? null, 'document_id' => $documentId]);
                $locked->touch();
                $this->notifyOthers($locked, $request->user());
                Audit::record($request->user(), 'chat.message_sent', $locked, ['message_id' => $message->id, 'attachment' => (bool) $documentId], $locked->type === 'internship' ? $locked->enrollment->programTerm->program_id : null);
            });
        } catch (Throwable $error) {
            if ($path) {
                Storage::disk('local')->delete($path);
            }
            throw $error;
        }

        return $this->show($request, $conversation);
    }

    /**
     * One bell notification per conversation, not one per message: while the person has an unread notification
     * for this chat it is updated (newest sender, moved to the top) instead of adding another.
     */
    private function notifyOthers(Conversation $conversation, User $sender): void
    {
        foreach (ChatAccess::participants($conversation) as $recipient) {
            if ($recipient->id === $sender->id || ! ChatAccess::scope(Conversation::withoutGlobalScope('participant')->whereKey($conversation->id), $recipient)->exists()) {
                continue;
            }
            $notification = new ChatMessageNotification($conversation->id, $sender->name, (bool) $conversation->is_synthetic);
            $unread = $recipient->unreadNotifications()->where('data->type', 'chat.message')->where('data->conversation_id', $conversation->id)->first();
            if ($unread) {
                $unread->forceFill(['data' => $notification->toDatabase($recipient), 'created_at' => now()])->save();
            } else {
                $recipient->notify($notification);
            }
        }
    }

    public function read(Request $request, Conversation $conversation)
    {
        $this->eligible($request);
        Gate::authorize('view', $conversation);
        $data = $request->validate(['last_message_id' => ['required', 'integer', 'min:1']]);
        abort_unless($conversation->messages()->whereKey($data['last_message_id'])->exists(), 422);
        DB::statement('INSERT INTO conversation_reads (conversation_id, user_id, last_message_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE last_message_id = GREATEST(last_message_id, VALUES(last_message_id))', [$conversation->id, $request->user()->id, $data['last_message_id']]);
        // Reading the chat also clears its bell notification.
        $request->user()->unreadNotifications()->where('data->type', 'chat.message')->where('data->conversation_id', $conversation->id)->update(['read_at' => now()]);

        return response()->noContent();
    }

    public function attachment(Request $request, ChatMessage $message)
    {
        $this->eligible($request);
        $conversation = Conversation::findOrFail($message->conversation_id); // the participant scope applies
        Gate::authorize('view', $conversation);
        $document = $message->document;
        abort_unless($document && Storage::disk($document->disk)->exists($document->path), 404);
        $headers = ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff'];
        if ($request->boolean('inline') && in_array($document->mime_type, ['image/jpeg', 'image/png', 'application/pdf'], true)) {
            return Storage::disk($document->disk)->response($document->path, $document->original_name, [...$headers, 'Content-Type' => $document->mime_type, 'X-Frame-Options' => 'SAMEORIGIN'], 'inline');
        }

        return Storage::disk($document->disk)->download($document->path, $document->original_name, $headers);
    }

    /** People this person may message (for New message and New group). */
    public function contacts(Request $request)
    {
        $this->eligible($request);

        $people = ChatDirectory::contacts($request->user());
        if (SyntheticData::excluded($request)) {
            $test = User::whereIn('id', $people->pluck('id'))->where('is_synthetic', true)->pluck('id')->flip();
            $people = $people->reject(fn ($u) => $test->has($u->id));
        }

        return response()->json(['data' => $people->map(fn ($u) => ['id' => $u->id, 'name' => $u->name, 'role' => $u->role->value])->values()]);
    }

    /** New message: opens (or creates) the one-on-one conversation with this person. */
    public function direct(Request $request)
    {
        $this->eligible($request);
        $data = $request->validate(['user_id' => ['required', 'integer']]);
        $other = User::findOrFail($data['user_id']);
        abort_unless(ChatDirectory::canContact($request->user(), $other), 403, 'You cannot message this person.');
        $pair = [min($request->user()->id, $other->id), max($request->user()->id, $other->id)];
        $id = DB::transaction(function () use ($request, $pair) {
            $key = 'direct:'.$pair[0].':'.$pair[1];
            $existing = DB::table('conversations')->where('context_key', $key)->lockForUpdate()->value('id');
            if ($existing) {
                // Someone who had left a one-on-one chat comes back to it.
                DB::table('conversation_members')->where('conversation_id', $existing)->whereIn('user_id', $pair)->update(['left_at' => null]);

                return $existing;
            }
            $id = DB::table('conversations')->insertGetId(['context_key' => $key, 'type' => 'direct', 'created_by' => $request->user()->id, 'created_at' => now(), 'updated_at' => now(),
                'is_synthetic' => SyntheticData::savingAsTest() || User::whereIn('id', $pair)->where('is_synthetic', true)->exists()]);
            foreach ($pair as $user) {
                DB::table('conversation_members')->insert(['conversation_id' => $id, 'user_id' => $user, 'added_by' => $request->user()->id, 'joined_at' => now()]);
            }
            Audit::record($request->user(), 'chat.direct_started', $request->user(), ['conversation_id' => $id]);

            return $id;
        });

        return $this->show($request, Conversation::findOrFail($id));
    }

    /** Create group: a name and members; the creator is its admin. */
    public function createGroup(Request $request)
    {
        $this->eligible($request);
        $data = $request->validate(['name' => ['required', 'string', 'max:120'], 'member_ids' => ['required', 'array', 'min:1', 'max:200'], 'member_ids.*' => ['integer', 'distinct']]);
        $members = $this->checkedMembers($request->user(), $data['member_ids'], collect([$request->user()]));
        $id = DB::transaction(function () use ($request, $data, $members) {
            $id = DB::table('conversations')->insertGetId(['context_key' => 'group:'.Str::uuid(), 'type' => 'group', 'name' => trim($data['name']), 'created_by' => $request->user()->id, 'created_at' => now(), 'updated_at' => now(),
                'is_synthetic' => SyntheticData::savingAsTest() || $members->contains(fn ($m) => (bool) $m->is_synthetic)]);
            DB::table('conversation_members')->insert(['conversation_id' => $id, 'user_id' => $request->user()->id, 'is_admin' => true, 'added_by' => $request->user()->id, 'joined_at' => now()]);
            foreach ($members as $member) {
                DB::table('conversation_members')->insert(['conversation_id' => $id, 'user_id' => $member->id, 'added_by' => $request->user()->id, 'joined_at' => now()]);
            }
            $this->notice($id, $request->user(), $request->user()->name.' created the group "'.trim($data['name']).'".');
            Audit::record($request->user(), 'chat.group_created', $request->user(), ['conversation_id' => $id, 'name' => trim($data['name']), 'member_ids' => $members->pluck('id')->all()]);

            return $id;
        });

        return response()->json($this->show($request, Conversation::findOrFail($id))->getData(true), 201);
    }

    /** Group admins: rename the group. */
    public function rename(Request $request, Conversation $conversation)
    {
        $this->groupAdmin($request, $conversation);
        $data = $request->validate(['name' => ['required', 'string', 'max:120']]);
        $before = $conversation->name;
        DB::transaction(function () use ($request, $conversation, $data, $before) {
            $conversation->forceFill(['name' => trim($data['name'])])->save();
            $this->notice($conversation->id, $request->user(), $request->user()->name.' renamed the group to "'.trim($data['name']).'".');
            Audit::record($request->user(), 'chat.group_renamed', $request->user(), ['conversation_id' => $conversation->id, 'before' => $before, 'after' => trim($data['name'])]);
        });

        return $this->show($request, $conversation);
    }

    /** Group admins: add members (people the admin may message, and allowed together with everyone in the group). */
    public function addMembers(Request $request, Conversation $conversation)
    {
        $this->groupAdmin($request, $conversation);
        $data = $request->validate(['user_ids' => ['required', 'array', 'min:1', 'max:200'], 'user_ids.*' => ['integer', 'distinct']]);
        $current = collect(ChatAccess::participants($conversation));
        $members = $this->checkedMembers($request->user(), $data['user_ids'], $current);
        DB::transaction(function () use ($request, $conversation, $members) {
            foreach ($members as $member) {
                DB::table('conversation_members')->updateOrInsert(['conversation_id' => $conversation->id, 'user_id' => $member->id],
                    ['left_at' => null, 'is_admin' => false, 'added_by' => $request->user()->id, 'joined_at' => now()]);
            }
            $this->notice($conversation->id, $request->user(), $request->user()->name.' added '.$members->pluck('name')->join(', ', ' and ').'.');
            Audit::record($request->user(), 'chat.group_members_added', $request->user(), ['conversation_id' => $conversation->id, 'user_ids' => $members->pluck('id')->all()]);
        });

        return $this->show($request, $conversation);
    }

    /** Group admins remove a member; anyone may remove themselves (leave). */
    public function removeMember(Request $request, Conversation $conversation, User $user)
    {
        $this->eligible($request);
        Gate::authorize('view', $conversation);
        abort_unless($conversation->type === 'group', 422, 'Only group members can be removed.');
        $leaving = $user->id === $request->user()->id;
        if (! $leaving) {
            $this->groupAdmin($request, $conversation);
        }
        abort_unless(DB::table('conversation_members')->where('conversation_id', $conversation->id)->where('user_id', $user->id)->whereNull('left_at')->exists(), 404);
        DB::transaction(function () use ($request, $conversation, $user, $leaving) {
            DB::table('conversation_members')->where('conversation_id', $conversation->id)->where('user_id', $user->id)->update(['left_at' => now(), 'is_admin' => false]);
            // A group always keeps an admin: the longest member takes over when the last admin leaves.
            $active = DB::table('conversation_members')->where('conversation_id', $conversation->id)->whereNull('left_at');
            if ((clone $active)->exists() && ! (clone $active)->where('is_admin', true)->exists()) {
                (clone $active)->orderBy('joined_at')->orderBy('id')->limit(1)->update(['is_admin' => true]);
            }
            $this->notice($conversation->id, $request->user(), $leaving ? $user->name.' left the group.' : $request->user()->name.' removed '.$user->name.'.');
            Audit::record($request->user(), $leaving ? 'chat.group_left' : 'chat.group_member_removed', $request->user(), ['conversation_id' => $conversation->id, 'user_id' => $user->id]);
        });

        return $leaving ? response()->noContent() : $this->show($request, $conversation);
    }

    /** Group admins make a member admin, or take it back (a group keeps at least one admin). */
    public function setAdmin(Request $request, Conversation $conversation, User $user)
    {
        $this->groupAdmin($request, $conversation);
        $data = $request->validate(['admin' => ['required', 'boolean']]);
        $row = DB::table('conversation_members')->where('conversation_id', $conversation->id)->where('user_id', $user->id)->whereNull('left_at');
        abort_unless((clone $row)->exists(), 404);
        if (! $data['admin']) {
            abort_unless(DB::table('conversation_members')->where('conversation_id', $conversation->id)->whereNull('left_at')->where('is_admin', true)->where('user_id', '!=', $user->id)->exists(), 422, 'A group needs at least one admin.');
        }
        DB::transaction(function () use ($request, $conversation, $user, $data, $row) {
            $row->update(['is_admin' => $data['admin']]);
            $this->notice($conversation->id, $request->user(), $data['admin'] ? $request->user()->name.' made '.$user->name.' a group admin.' : $user->name.' is no longer a group admin.');
            Audit::record($request->user(), 'chat.group_admin_changed', $request->user(), ['conversation_id' => $conversation->id, 'user_id' => $user->id, 'admin' => $data['admin']]);
        });

        return $this->show($request, $conversation);
    }

    private function groupAdmin(Request $request, Conversation $conversation): void
    {
        $this->eligible($request);
        Gate::authorize('view', $conversation);
        abort_unless($conversation->type === 'group', 422, 'This is not a group.');
        abort_unless(DB::table('conversation_members')->where('conversation_id', $conversation->id)->where('user_id', $request->user()->id)->whereNull('left_at')->where('is_admin', true)->exists(), 403, 'Only group admins can do this.');
    }

    /** People the actor may message, who may also be together with everyone already in the conversation. */
    private function checkedMembers(User $actor, array $ids, $current)
    {
        $allowed = ChatDirectory::contacts($actor)->keyBy('id');
        $people = collect($ids)->map(fn ($id) => (int) $id)->reject(fn ($id) => $id === $actor->id)->unique()->values();
        $missing = $people->reject(fn ($id) => $allowed->has($id));
        if ($missing->isNotEmpty()) {
            throw ValidationException::withMessages(['member_ids' => 'You cannot add some of these people to a chat.']);
        }
        $members = User::whereIn('id', $people)->get();
        foreach ($members as $member) {
            foreach ($current->merge($members)->unique('id') as $other) {
                if ($other->id !== $member->id && ! ChatDirectory::compatible($member, $other)) {
                    throw ValidationException::withMessages(['member_ids' => $member->name.' and '.$other->name.' cannot be in the same chat: a supervisor only chats with their own interns.']);
                }
            }
        }

        return $members;
    }

    /** A line in the chat about a membership change ("Maria added Ana."). */
    private function notice(int $conversationId, User $actor, string $text): void
    {
        DB::table('chat_messages')->insert(['conversation_id' => $conversationId, 'sender_id' => $actor->id, 'client_id' => (string) Str::uuid(), 'kind' => 'system', 'body' => $text, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('conversations')->where('id', $conversationId)->update(['updated_at' => now()]);
    }
}
