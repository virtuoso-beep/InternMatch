<?php

namespace App\Http\Controllers;

use App\Enums\AccountStatus;
use App\Enums\Role;
use App\Models\User;
use App\Services\AccountActivation;
use App\Services\HostAccess;
use App\Services\StudentAccess;
use Illuminate\Http\Request;
use Illuminate\Validation\Rules\Password;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Spec §17A-B activation links: issued by staff, completed by the account holder (no sign-in needed). */
class AccountActivationController extends Controller
{
    /** One account (see allowed() for who may send). */
    public function issue(Request $request, User $user)
    {
        abort_unless($this->allowed($request->user(), $user), 403);
        AccountActivation::issue($request->user(), $user);

        return response()->json(['data' => ['sent_to' => $user->email, 'expires_in_hours' => config('internmatch.activation_hours')]], 202);
    }

    /**
     * Ticked accounts: a new link to each one that is still not activated. Accounts that are already active, disabled,
     * without an e-mail or outside the sender's programs are skipped and listed with the reason.
     */
    public function issueMany(Request $request)
    {
        $actor = $request->user();
        abort_unless(in_array($actor->role, [Role::Admin, Role::Coordinator], true), 403);
        $data = $request->validate(['user_ids' => ['required', 'array', 'min:1', 'max:200'], 'user_ids.*' => ['integer', 'distinct']]);
        $sent = [];
        $skipped = [];
        foreach (User::whereIn('id', $data['user_ids'])->orderBy('name')->get() as $user) {
            $reason = match (true) {
                ! $this->allowed($actor, $user) => 'not in your programs',
                $user->status !== AccountStatus::Pending => 'already activated',
                ! $user->email => 'no e-mail address',
                default => null,
            };
            if ($reason) {
                $skipped[] = ['name' => $user->name, 'reason' => $reason];

                continue;
            }
            try {
                AccountActivation::issue($actor, $user);
                $sent[] = $user->name;
            } catch (HttpException $e) {
                $skipped[] = ['name' => $user->name, 'reason' => $e->getMessage()];
            }
        }
        $missing = count($data['user_ids']) - count($sent) - count($skipped);

        return response()->json(['data' => ['sent' => count($sent), 'skipped' => $skipped, 'not_found' => $missing,
            'expires_in_hours' => config('internmatch.activation_hours')]], 202);
    }

    /** Administrators may send a link to any account; coordinators only to students in their assigned programs. */
    private function allowed(User $actor, User $user): bool
    {
        return $actor->role === Role::Admin
            || ($actor->role === Role::Coordinator && $user->role === Role::Student
                && StudentAccess::enrollments($actor)->whereHas('student', fn ($query) => $query->where('user_id', $user->id))->exists())
            // A supervisor of one of the coordinator's companies (added from the company page).
            || ($actor->role === Role::Coordinator && $user->role === Role::Supervisor
                && HostAccess::query($actor)->whereHas('supervisors', fn ($query) => $query->whereKey($user->id))->exists());
    }

    public function show(string $token)
    {
        abort_unless(AccountActivation::find($token), 410, 'This activation link is no longer valid. Ask your coordinator to send a new one.');

        return response()->json(['data' => ['valid' => true]], headers: ['Cache-Control' => 'no-store']);
    }

    public function complete(Request $request)
    {
        $data = $request->validate([
            'token' => ['required', 'string', 'size:64'],
            'password' => ['required', 'confirmed', Password::min(12)->mixedCase()->numbers()->symbols()],
        ]);
        AccountActivation::complete($data['token'], $data['password']);

        return response()->json(['data' => ['activated' => true]]);
    }
}
