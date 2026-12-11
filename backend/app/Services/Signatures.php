<?php

namespace App\Services;

use App\Enums\Role;
use App\Models\User;
use App\Models\UserSignature;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Saved signatures of the people who authorize documents: deans, HTE supervisors and practicum coordinators.
 *
 * - Stored encrypted (APP_KEY) on the private disk, never on the public disk and never in an API response.
 * - Only the owner can see their own image (MySignatureController::image). Every other use is a document the
 *   system generates (evaluation PDF, approval slips), which reads it through dataUrl().
 * - A version is kept for good once saved, so a signed document always shows the signature it was signed with.
 */
class Signatures
{
    public const ROLES = [Role::Dean, Role::Supervisor, Role::Coordinator];

    private const PREFIX = 'data:image/png;base64,';

    public static function canHave(User $user): bool
    {
        return in_array($user->role, self::ROLES, true);
    }

    public static function current(User $user): ?UserSignature
    {
        return UserSignature::where('user_id', $user->id)->whereNull('replaced_at')->latest('id')->first();
    }

    /** Save (or replace) the user's signature from a PNG data URL. */
    public static function save(User $user, string $dataUrl): UserSignature
    {
        abort_unless(self::canHave($user), 403, 'Only deans, HTE supervisors and practicum coordinators can save a signature.');
        $bytes = self::png($dataUrl);
        $path = 'signatures/'.$user->id.'/'.Str::uuid()->toString().'.sig';
        Storage::disk('local')->put($path, Crypt::encryptString(base64_encode($bytes)));

        return DB::transaction(function () use ($user, $bytes, $path) {
            $before = UserSignature::where('user_id', $user->id)->whereNull('replaced_at')->lockForUpdate()->get();
            foreach ($before as $old) {
                $old->update(['replaced_at' => now()]);
            }
            $signature = UserSignature::create(['user_id' => $user->id, 'path' => $path, 'sha256' => hash('sha256', $bytes)]);
            // The audit keeps who and when, never the image.
            Audit::record($user, $before->isEmpty() ? 'signature.saved' : 'signature.replaced', $signature, ['version' => $signature->id]);

            return $signature;
        });
    }

    /** The PNG bytes, checked against the stored hash. Null when the file is missing or was altered. */
    public static function bytes(UserSignature $signature): ?string
    {
        $stored = Storage::disk('local')->get($signature->path);
        if ($stored === null) {
            return null;
        }
        try {
            $bytes = base64_decode(Crypt::decryptString($stored), true);
        } catch (\Throwable) {
            return null;
        }

        return $bytes !== false && hash_equals($signature->sha256, hash('sha256', $bytes)) ? $bytes : null;
    }

    /** For generated documents only (PDF views). */
    public static function dataUrl(?int $signatureId): ?string
    {
        $signature = $signatureId ? UserSignature::find($signatureId) : null;
        $bytes = $signature ? self::bytes($signature) : null;

        return $bytes === null ? null : self::PREFIX.base64_encode($bytes);
    }

    /** A real PNG of sensible size, as raw bytes. */
    public static function png(string $dataUrl): string
    {
        $bytes = str_starts_with($dataUrl, self::PREFIX) && strlen($dataUrl) <= 400000
            ? base64_decode(substr($dataUrl, strlen(self::PREFIX)), true) : false;
        $size = $bytes === false ? false : @getimagesizefromstring($bytes);
        if ($size === false || ($size[2] ?? null) !== IMAGETYPE_PNG || $size[0] > 2000 || $size[1] > 1000) {
            throw ValidationException::withMessages(['signature' => 'The signature must be a PNG image no larger than 2000 by 1000 pixels.']);
        }

        return $bytes;
    }
}
