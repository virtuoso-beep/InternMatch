<?php

namespace App\Http\Controllers;

use App\Services\Signatures;
use Illuminate\Http\Request;

/**
 * The signed-in user's own saved signature. There is no route that takes another user's id: a signature can only
 * be seen by its owner, and is otherwise used only inside documents the system generates.
 */
class MySignatureController extends Controller
{
    public function show(Request $request)
    {
        $user = $request->user();
        $current = Signatures::canHave($user) ? Signatures::current($user) : null;

        return response()->json(['data' => [
            'can_have' => Signatures::canHave($user),
            'has_signature' => $current !== null,
            'saved_at' => $current?->created_at?->toIso8601String(),
        ]], headers: ['Cache-Control' => 'no-store']);
    }

    public function store(Request $request)
    {
        abort_unless(Signatures::canHave($request->user()), 403, 'Only deans, HTE supervisors and practicum coordinators can save a signature.');
        $data = $request->validate([
            'signature' => ['required', 'string', 'max:400000'],
            // Replacing needs a deliberate second step, so a signature is not changed by accident.
            'replace' => ['sometimes', 'boolean'],
        ]);
        $current = Signatures::current($request->user());
        abort_if($current && ! $request->boolean('replace'), 409, 'You already saved a signature. Choose "Replace my signature" to change it.');
        $signature = Signatures::save($request->user(), $data['signature']);

        return response()->json(['data' => ['has_signature' => true, 'saved_at' => $signature->created_at->toIso8601String()]], 201);
    }

    /** The owner's own image, for the preview on their profile. Never cached, never offered as a download. */
    public function image(Request $request)
    {
        $user = $request->user();
        $current = Signatures::canHave($user) ? Signatures::current($user) : null;
        $bytes = $current ? Signatures::bytes($current) : null;
        abort_if($bytes === null, 404);

        return response($bytes, 200, [
            'Content-Type' => 'image/png',
            'Content-Disposition' => 'inline; filename="signature.png"',
            'Cache-Control' => 'no-store, private',
            'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => "default-src 'none'",
        ]);
    }
}
