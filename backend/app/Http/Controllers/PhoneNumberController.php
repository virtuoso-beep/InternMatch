<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Services\HostAccess;
use App\Support\PhoneNumber;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Live check behind the phone number boxes: is the number valid, how it will be saved, and whether it is
 * already used. Read-only. A personal number used by another account is an error (one number per account);
 * a company number used by another company is only a warning (offices often share a line). It never
 * reveals who else uses a personal number.
 */
class PhoneNumberController extends Controller
{
    public function check(Request $request): JsonResponse
    {
        $data = $request->validate([
            'number' => ['required', 'string', 'max:40'],
            'for' => ['required', 'in:profile,host'],
            'host_id' => ['nullable', 'integer'],
        ]);
        $user = $request->user();
        $number = PhoneNumber::normalize($data['number']);
        $forProfile = $data['for'] === 'profile';
        $valid = $forProfile
            ? PhoneNumber::isMobile($number)
            : PhoneNumber::isMobile($number) || PhoneNumber::isLandline($number);
        $result = [
            'valid' => $valid,
            'number' => $valid ? $number : null,
            'display' => $valid ? PhoneNumber::display($number) : null,
            'message' => $valid ? null : ($forProfile ? PhoneNumber::MOBILE_MESSAGE : PhoneNumber::PHONE_MESSAGE),
            'duplicate' => false,
            'blocking' => false,
            'duplicate_message' => null,
        ];
        if (! $valid) {
            return response()->json($result);
        }

        if ($forProfile) {
            $taken = DB::table('user_profiles')->where('contact_number', $number)->where('user_id', '!=', $user->id)
                ->whereIn('user_id', DB::table('users')->select('id')->where('is_synthetic', (bool) $user->is_synthetic))->exists();
            if ($taken) {
                $result['duplicate'] = true;
                $result['blocking'] = true;
                $result['duplicate_message'] = 'This mobile number is already used by another account. Enter your own number, or ask your coordinator if you share a phone.';
            }

            return response()->json($result);
        }

        abort_unless(in_array($user->role, [Role::Admin, Role::Coordinator, Role::Supervisor, Role::Student], true), 403);
        $others = DB::table('host_establishments')->where('contact_number', $number)
            ->when($data['host_id'] ?? null, fn ($query, $id) => $query->where('id', '!=', $id))
            ->pluck('id');
        if ($others->isNotEmpty()) {
            // Name only companies this person may already see; otherwise just say "another company".
            $names = $user->role === Role::Student ? collect() : HostAccess::query($user)->whereIn('host_establishments.id', $others)->limit(3)->pluck('name');
            $result['duplicate'] = true;
            $result['duplicate_message'] = $names->isNotEmpty()
                ? 'Also listed for '.$names->join(', ').'. You can still save it if the companies share this line.'
                : 'Another company already lists this number. You can still save it if they share this line.';
        }

        return response()->json($result);
    }
}
