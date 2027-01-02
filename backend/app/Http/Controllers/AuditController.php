<?php

namespace App\Http\Controllers;

use App\Enums\Permission;
use App\Enums\Role;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AuditController extends Controller
{
    /**
     * Audit trail within the user's scope. Search (actor, action, record id) and the action filter apply to every
     * record, not one page; "actions" lists each action with its count. export=1 returns every matching record
     * (up to 5,000) for the CSV download.
     */
    public function __invoke(Request $request)
    {
        $user = $request->user();
        abort_unless($user->hasPermission(Permission::ViewAudit), 403);
        $filters = $request->validate(['search' => ['nullable', 'string', 'max:100'], 'action' => ['nullable', 'string', 'max:100'], 'export' => ['nullable', 'boolean']]);
        $search = trim($filters['search'] ?? '');
        $scoped = function () use ($user, $search, $request) {
            $query = SyntheticData::shared($request, DB::table('audit_logs'), 'audit_logs.is_synthetic')->leftJoin('users', 'users.id', '=', 'audit_logs.actor_id');
            if ($user->role !== Role::Admin) {
                $query->whereIn('audit_logs.program_id', $user->programs()->select('programs.id'));
            }

            return $query->when($search !== '', fn ($q) => $q->where(fn ($q) => $q->where('users.name', 'like', "%{$search}%")
                ->orWhere('audit_logs.action', 'like', '%'.str_replace(' ', '%', mb_strtolower($search)).'%')
                ->orWhere('audit_logs.subject_id', ctype_digit($search) ? (int) $search : -1)));
        };
        $records = $scoped()->when($filters['action'] ?? null, fn ($q, $action) => $q->where('audit_logs.action', $action))
            ->select('audit_logs.id', 'audit_logs.action', 'audit_logs.program_id', 'audit_logs.subject_type', 'audit_logs.subject_id', 'audit_logs.created_at', 'users.name as actor_name')
            ->orderByDesc('audit_logs.id');
        if ($request->boolean('export')) {
            return response()->json(['data' => $records->limit(5000)->get()], headers: ['Cache-Control' => 'no-store']);
        }
        $actions = $scoped()->selectRaw('audit_logs.action, count(*) as n')->groupBy('audit_logs.action')->orderBy('audit_logs.action')->pluck('n', 'action');

        return response()->json([...$records->paginate(50)->toArray(), 'actions' => $actions], headers: ['Cache-Control' => 'no-store']);
    }
}
