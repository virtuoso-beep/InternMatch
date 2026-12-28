<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\Permission;
use App\Enums\Role;
use App\Http\Resources\AuthenticatedUserResource;
use App\Models\User;
use App\Services\Audit;
use App\Support\SyntheticData;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;

class AccountController extends Controller
{
    public function index(Request $request)
    {
        abort_unless($request->user()->hasPermission(Permission::ManageAccounts), 403);

        $filters = $request->validate(['search' => 'nullable|string|max:255', 'role' => ['nullable', Rule::enum(Role::class)], 'status' => ['nullable', Rule::enum(AccountStatus::class)]]);
        $searched = fn () => SyntheticData::shared($request, User::query(), 'users.is_synthetic')
            ->when($filters['search'] ?? null, fn ($q, $s) => $q->where(fn ($q) => $q->where('name', 'like', '%'.$s.'%')->orWhere('email', 'like', '%'.$s.'%')->orWhereHas('student', fn ($q) => $q->where('student_number', 'like', '%'.$s.'%'))));
        // Counts for the role and status tabs over every account (the other filter and the search applied).
        $counts = [
            'roles' => $searched()->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))->selectRaw('role, count(*) as n')->groupBy('role')->pluck('n', 'role'),
            'statuses' => $searched()->when($filters['role'] ?? null, fn ($q, $v) => $q->where('role', $v))->selectRaw('status, count(*) as n')->groupBy('status')->pluck('n', 'status'),
        ];
        $accounts = $searched()->select('id', 'name', 'email', 'role', 'status')
            ->when($filters['role'] ?? null, fn ($q, $v) => $q->where('role', $v))
            ->when($filters['status'] ?? null, fn ($q, $v) => $q->where('status', $v))
            ->with(['programs:id,code', 'hostEstablishments:id,name'])->orderBy('name')->orderBy('id')->paginate(50)->withQueryString();
        $accounts->getCollection()->each(function (User $account) use ($request) {
            $identity = (new AuthenticatedUserResource($account))->toArray($request);
            $account->setAttribute('program_label', $identity['program_label']);
        });

        return response()->json([...$accounts->toArray(), 'counts' => $counts], headers: ['Cache-Control' => 'no-store']);
    }

    public function assignHosts(Request $request, User $user)
    {
        Gate::authorize('updateAccess', $user);
        abort_unless($user->role === Role::Supervisor, 422, 'Host assignments require a supervisor account.');
        $data = $request->validate(['host_ids' => ['present', 'array', 'max:100'], 'host_ids.*' => ['required', 'integer', 'distinct', 'exists:host_establishments,id']]);
        DB::transaction(function () use ($request, $user, $data) {
            $before = $user->hostEstablishments()->pluck('host_establishments.id')->all();
            $user->hostEstablishments()->sync($data['host_ids']);
            Audit::record($request->user(), 'account.host_access_updated', $user, ['before' => $before, 'after' => $data['host_ids']]);
        });

        return response()->noContent();
    }

    public function store(Request $request)
    {
        abort_unless($request->user()->hasPermission(Permission::ManageAccounts), 403);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'], 'email' => ['required', 'email', 'max:255', Rule::unique('users')->where('is_synthetic', SyntheticData::savingAsTest())],
            'password' => ['required', 'string', 'max:128', Password::min(12)],
            'role' => ['required', Rule::enum(Role::class)], 'status' => ['required', Rule::enum(AccountStatus::class)],
        ]);
        // Only an administrator can create another administrator.
        abort_if($data['role'] === Role::Admin->value && $request->user()->role !== Role::Admin, 403);
        $user = DB::transaction(function () use ($request, $data) {
            $user = new User(['name' => $data['name'], 'email' => $data['email'], 'password' => $data['password']]);
            $user->role = $data['role'];
            $user->status = $data['status'];
            $user->save();
            Audit::record($request->user(), 'account.created', $user, ['role' => $data['role'], 'status' => $data['status']]);

            return $user;
        });

        return response()->json(['data' => $user->only(['id', 'name', 'email', 'role', 'status'])], 201);
    }
}
