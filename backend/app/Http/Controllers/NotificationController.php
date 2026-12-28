<?php

namespace App\Http\Controllers;

use App\Support\SyntheticData;
use Illuminate\Http\Request;

class NotificationController extends Controller
{
    public function index(Request $request)
    {
        // Tabs, search and type apply to the whole inbox, not one page; the tab counts cover it all.
        $data = $request->validate(['status' => ['nullable', 'in:all,unread,read'], 'search' => ['nullable', 'string', 'max:100'], 'type' => ['nullable', 'in:messages,events']]);
        $search = trim($data['search'] ?? '');
        $hideTest = SyntheticData::excluded($request);
        $base = fn () => $request->user()->notifications()
            ->when($hideTest, fn ($q) => $q->where('is_synthetic', false))
            ->when($search !== '', fn ($q) => $q->where('data', 'like', '%'.addcslashes($search, '%_\\').'%'))
            ->when(($data['type'] ?? null) === 'messages', fn ($q) => $q->where('data', 'like', '%"conversation_id"%'))
            ->when(($data['type'] ?? null) === 'events', fn ($q) => $q->where('data', 'not like', '%"conversation_id"%'));
        $query = $base();
        if (($data['status'] ?? 'all') === 'unread') {
            $query->whereNull('read_at');
        }
        if (($data['status'] ?? 'all') === 'read') {
            $query->whereNotNull('read_at');
        }
        $page = $query->orderByDesc('id')->paginate(30)->toArray();
        $page['unread_count'] = $request->user()->unreadNotifications()->when($hideTest, fn ($q) => $q->where('is_synthetic', false))->count();
        $page['counts'] = ['all' => $base()->count(), 'unread' => $base()->whereNull('read_at')->count(), 'read' => $base()->whereNotNull('read_at')->count()];

        return response()->json($page, headers: ['Cache-Control' => 'no-store']);
    }

    public function read(Request $request, string $notification)
    {
        $request->user()->notifications()->whereKey($notification)->firstOrFail()->markAsRead();

        return response()->noContent();
    }

    public function readAll(Request $request)
    {
        // Only what this view shows: in real mode, test notifications stay as they are.
        $request->user()->unreadNotifications()->when(SyntheticData::excluded($request), fn ($q) => $q->where('is_synthetic', false))->update(['read_at' => now()]);

        return response()->noContent();
    }
}
