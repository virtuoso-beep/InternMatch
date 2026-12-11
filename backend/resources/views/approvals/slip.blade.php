<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>{{ $title }}</title>
<style>
    body { font-family: 'DejaVu Sans', sans-serif; font-size: 10.5pt; color: #111; margin: 36px 44px; }
    .head { text-align: center; border-bottom: 2px solid #6b1a24; padding-bottom: 10px; margin-bottom: 18px; }
    .head img { width: 54px; height: 54px; }
    .head h1 { font-size: 15pt; margin: 6px 0 2px; }
    .head p { margin: 0; font-size: 9.5pt; color: #444; }
    table.rows { width: 100%; border-collapse: collapse; }
    table.rows td { border-bottom: 1px solid #ddd; padding: 7px 4px; vertical-align: top; }
    table.rows td.label { width: 34%; color: #555; }
    .stamp { margin-top: 26px; padding: 8px 10px; border: 1px solid #1d7a46; color: #1d7a46; font-weight: bold; display: inline-block; }
    .sign { margin-top: 40px; width: 280px; text-align: center; }
    .sign img { height: 56px; max-width: 260px; margin-bottom: -10px; }
    .sign .line { border-top: 1px solid #111; padding-top: 3px; font-weight: bold; }
    .sign .role { font-size: 9pt; color: #444; }
    .note { margin-top: 30px; font-size: 8.5pt; color: #555; }
    .test { position: fixed; bottom: 6px; right: 10px; color: #8a1c1c; font-size: 8pt; }
</style>
</head>
<body>
<div class="head">
    <img src="{{ $seal }}" alt="">
    <h1>{{ $title }}</h1>
    <p>University of Mindanao Tagum College · InternMatch</p>
</div>
<table class="rows">
    @foreach ($rows as $label => $value)
        <tr><td class="label">{{ $label }}</td><td>{{ $value ?? '—' }}</td></tr>
    @endforeach
</table>
<div class="stamp">APPROVED</div>
<div class="sign">
    @if ($signature)<img src="{{ $signature }}" alt="">@else<div style="height:46px;"></div>@endif
    <div class="line">{{ $signer }}</div>
    <div class="role">Dean{{ $signedAt ? ' · '.$signedAt : '' }}</div>
</div>
<p class="note">
    @if ($signature)
        Signed electronically with the Dean's saved signature at the time of approval.
    @else
        Approved electronically. The Dean had not saved a signature when this was approved.
    @endif
    The approved file is not changed; match it with the SHA-256 fingerprint above.
</p>
@if ($synthetic)<div class="test">InternMatch test data - not an official record</div>@endif
</body>
</html>
