<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\User;
use App\Services\AccountActivation;
use App\Services\Audit;
use App\Services\HostAccess;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * A company's supervisors, managed by the coordinator from the company page: list them, add one by name and e-mail
 * (the account is created and linked, and the supervisor gets an e-mail to set their own password; nobody handles
 * passwords), or remove one from the company (the account itself stays). An e-mail that already belongs to a
 * supervisor only links that account to this company too.
 */
class HostSupervisorController extends Controller
{
    private function host(Request $request, int $host)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $record = HostAccess::query($request->user())->find($host);
        abort_unless($record, 404, 'This company was not found, or it is not one of your companies.');

        return $record;
    }

    public function index(Request $request, int $host)
    {
        $record = $this->host($request, $host);
        $people = $record->supervisors()->where('role', Role::Supervisor)->orderBy('name')->get(['users.id', 'name', 'email', 'status']);
        $states = AccountActivation::statusFor($people->pluck('id')->all());

        return response()->json(['data' => $people->map(fn (User $u) => [
            'id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'status' => $u->status->value,
            'activation' => $states[$u->id] ?? null,
            'interns' => DB::table('placements')->where('host_establishment_id', $record->id)->where('supervisor_id', $u->id)
                ->whereIn('status', ['approved', 'active'])->count(),
        ])->values()]);
    }

    public function store(Request $request, int $host)
    {
        $record = $this->host($request, $host);
        $data = $request->validate(['name' => ['required', 'string', 'max:255'], 'email' => ['required', 'email', 'max:255']]);
        $email = Str::lower(trim($data['email']));
        $existing = User::withTrashed()->whereRaw('LOWER(email) = ?', [$email])->first();
        if ($existing && ($existing->trashed() || $existing->role !== Role::Supervisor)) {
            throw ValidationException::withMessages(['email' => $existing->trashed()
                ? 'This e-mail belongs to an archived account. Ask the administrator to restore it.'
                : 'This e-mail is already used by a '.$existing->role->value.' account. Use the supervisor\'s own e-mail.']);
        }
        $created = false;
        $user = DB::transaction(function () use ($request, $record, $data, $email, $existing, &$created) {
            $user = $existing;
            if (! $user) {
                $user = new User(['name' => trim($data['name']), 'email' => $email, 'password' => Str::random(64)]);
                $user->role = Role::Supervisor;
                $user->status = AccountStatus::Pending;
                $user->save();
                if ($record->is_synthetic) {
                    DB::table('users')->where('id', $user->id)->update(['is_synthetic' => true]);
                }
                $created = true;
                Audit::record($request->user(), 'account.created', $user, ['role' => 'supervisor', 'status' => 'pending', 'host_establishment_id' => $record->id]);
            }
            abort_if($record->supervisors()->whereKey($user->id)->exists(), 422, $user->name.' is already a supervisor of this company.');
            $record->supervisors()->attach($user->id);
            Audit::record($request->user(), 'host.supervisor_added', $record, ['user_id' => $user->id, 'new_account' => $created]);

            return $user;
        });
        $sent = false;
        if ($created) {
            try {
                AccountActivation::issue($request->user(), $user);
                $sent = true;
            } catch (\Throwable $error) {
                report($error);
            }
        }

        return response()->json(['data' => ['id' => $user->id, 'name' => $user->name, 'email' => $user->email], 'new_account' => $created, 'activation_sent' => $sent], 201);
    }

    /** Correct a supervisor's name or e-mail. A new e-mail on an account not activated yet gets a new link. */
    public function update(Request $request, int $host, int $user)
    {
        $record = $this->host($request, $host);
        $person = $record->supervisors()->where('role', Role::Supervisor)->whereKey($user)->firstOrFail();
        $data = $request->validate(['name' => ['required', 'string', 'max:255'], 'email' => ['required', 'email', 'max:255']]);
        $email = Str::lower(trim($data['email']));
        if (User::withTrashed()->whereRaw('LOWER(email) = ?', [$email])->whereKeyNot($person->id)->exists()) {
            throw ValidationException::withMessages(['email' => 'Another account already uses this e-mail.']);
        }
        $changedEmail = Str::lower((string) $person->email) !== $email;
        $before = $person->only(['name', 'email']);
        DB::transaction(function () use ($request, $person, $data, $email, $before) {
            $person->forceFill(['name' => trim($data['name']), 'email' => $email])->save();
            Audit::record($request->user(), 'account.supervisor_updated', $person, ['before' => $before, 'after' => $person->only(['name', 'email'])]);
        });
        $sent = false;
        if ($changedEmail && $person->status === AccountStatus::Pending) {
            try {
                AccountActivation::issue($request->user(), $person);
                $sent = true;
            } catch (\Throwable $error) {
                report($error);
            }
        }

        return response()->json(['data' => $person->only(['id', 'name', 'email']), 'activation_sent' => $sent]);
    }

    public function destroy(Request $request, int $host, int $user)
    {
        $record = $this->host($request, $host);
        $person = $record->supervisors()->where('role', Role::Supervisor)->whereKey($user)->firstOrFail();
        abort_if(DB::table('placements')->where('host_establishment_id', $record->id)->where('supervisor_id', $person->id)
            ->whereIn('status', ['approved', 'active'])->exists(), 422, $person->name.' still supervises interns here. Assign them another supervisor first.');
        $record->supervisors()->detach($person->id);
        Audit::record($request->user(), 'host.supervisor_removed', $record, ['user_id' => $person->id]);

        return response()->noContent();
    }
}
