<?php

namespace App\Services;

use App\Enums\AccountStatus;
use App\Models\User;
use App\Notifications\AccountActivationLink;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Spec §17A-B: emailed one-time activation links (decision #9, 72 hours by default).
 * - Only a SHA-256 hash of the token is stored; the raw token exists only in the e-mail.
 * - Issuing a new link revokes any earlier unused link for that user.
 * - A link works once, then sets the password, activates a pending account and is marked used.
 * Roster imports provision new student accounts as pending and issue these links; no password is ever handed out.
 * Supervisor links (handout) are e-mailed; only when the e-mail fails is the link shown to the coordinator to copy.
 * They never expire, but still work only once and stop working when a newer link is made.
 */
class AccountActivation
{
    public static function issue(User $actor, User $user): void
    {
        abort_if(! $user->email, 422, 'The account has no e-mail address to send the link to.');
        $token = self::create($actor, $user, 'email');
        $user->notify(new AccountActivationLink(config('internmatch.portal_url').'/activate?token='.$token, config('internmatch.activation_hours')));
    }

    /**
     * A one-time link for a supervisor, e-mailed to them. Never expires. The link is returned (token) only when the
     * e-mail could not be sent, so the coordinator can copy it instead; a sent link is never shown to anyone else.
     *
     * @return array{token: ?string, emailed: bool}
     */
    public static function handout(User $actor, User $user): array
    {
        abort_if(! $user->email, 422, 'Add the e-mail first: they sign in with it.');
        $token = self::create($actor, $user, 'hand');
        try {
            $user->notify(new AccountActivationLink(config('internmatch.portal_url').'/activate?token='.$token, null));
            $emailed = true;
        } catch (\Throwable $error) {
            report($error);
            $emailed = false;
        }

        return ['token' => $emailed ? null : $token, 'emailed' => $emailed];
    }

    /** True while the link can still be used (hand-given links have no time limit). */
    private static function current(object $row): bool
    {
        return ! $row->used_at && ! $row->revoked_at && (($row->delivery ?? 'email') === 'hand' || now()->lt($row->expires_at));
    }

    private static function create(User $actor, User $user, string $delivery): string
    {
        abort_if($user->status === AccountStatus::Disabled, 422, 'Disabled accounts cannot be activated. Re-enable the account first.');
        $hours = config('internmatch.activation_hours');
        $token = Str::random(64);
        DB::transaction(function () use ($actor, $user, $token, $hours, $delivery) {
            User::whereKey($user->id)->lockForUpdate()->firstOrFail();
            // Read first, then update by id: updating by user_id for an account with no link yet locks the end of the index,
            // so two coordinators adding a supervisor at the same moment would deadlock.
            $open = DB::table('account_activations')->where('user_id', $user->id)->whereNull('used_at')->whereNull('revoked_at')->pluck('id');
            if ($open->isNotEmpty()) {
                DB::table('account_activations')->whereIn('id', $open)->update(['revoked_at' => now(), 'updated_at' => now()]);
            }
            DB::table('account_activations')->insert([
                'user_id' => $user->id, 'token_hash' => hash('sha256', $token), 'issued_by' => $actor->id, 'delivery' => $delivery,
                // The column needs a value; a hand-given link ignores it (see current()).
                'expires_at' => $delivery === 'hand' ? '2038-01-01 00:00:00' : now()->addHours($hours), 'created_at' => now(), 'updated_at' => now(),
            ]);
            Audit::record($actor, 'account.activation_issued', $user, ['expires_in_hours' => $delivery === 'hand' ? null : $hours, 'delivery' => $delivery]);
        });

        return $token;
    }

    /**
     * Current activation state per user, from the latest link: activated, link_sent or expired
     * (an account with no link yet is absent from the result).
     *
     * @param  array<int>  $userIds
     * @return array<int, string>
     */
    public static function statusFor(array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }
        $latest = DB::table('account_activations')->whereIn('user_id', $userIds)
            ->whereIn('id', DB::table('account_activations')->whereIn('user_id', $userIds)->selectRaw('MAX(id)')->groupBy('user_id'))
            ->get(['user_id', 'used_at', 'revoked_at', 'expires_at', 'delivery']);

        return $latest->mapWithKeys(fn ($row) => [$row->user_id => $row->used_at ? 'activated'
            : (self::current($row) ? 'link_sent' : 'expired')])->all();
    }

    /** @return object|null the active, unexpired activation row for this raw token */
    public static function find(string $token): ?object
    {
        $row = DB::table('account_activations')->where('token_hash', hash('sha256', $token))->first();

        return $row && self::current($row) ? $row : null;
    }

    public static function complete(string $token, string $password): User
    {
        return DB::transaction(function () use ($token, $password) {
            $row = DB::table('account_activations')->where('token_hash', hash('sha256', $token))->lockForUpdate()->first();
            abort_unless($row && self::current($row), 410, 'This activation link is no longer valid. Ask your coordinator to send a new one.');
            $user = User::whereKey($row->user_id)->lockForUpdate()->firstOrFail();
            abort_if($user->status === AccountStatus::Disabled, 410, 'This account is disabled. Contact your coordinator.');
            $user->forceFill([
                'password' => $password, 'must_change_password' => false, 'remember_token' => Str::random(60),
                // Using an e-mailed link proves the address receives mail (a link given by hand does not).
                'email_verified_at' => $user->email_verified_at ?? (($row->delivery ?? 'email') === 'email' ? now() : null),
                'status' => $user->status === AccountStatus::Pending ? AccountStatus::Active : $user->status,
            ])->save();
            DB::table('account_activations')->where('id', $row->id)->update(['used_at' => now(), 'updated_at' => now()]);
            Audit::record($user, 'account.activated', $user, []);

            return $user;
        });
    }
}
