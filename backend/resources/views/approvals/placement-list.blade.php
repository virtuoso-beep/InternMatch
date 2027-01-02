@php($date = fn ($d) => $d ? \Carbon\CarbonImmutable::parse($d)->format('M j, Y') : '—')
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>{{ $title }}</title>
<style>
    @page { margin: 30px 36px 40px; }
    body { font-family: 'DejaVu Sans', sans-serif; font-size: 8.5pt; color: #111; }
    .head { text-align: center; border-bottom: 2px solid #6b1a24; padding-bottom: 8px; margin-bottom: 10px; }
    .head img { width: 46px; height: 46px; }
    .head h1 { font-size: 14pt; margin: 4px 0 2px; }
    .head p { margin: 0; font-size: 9pt; color: #444; }
    h2 { font-size: 10pt; margin: 14px 0 4px; color: #6b1a24; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th { text-align: left; font-size: 8pt; color: #444; border-bottom: 1px solid #6b1a24; padding: 4px; }
    td { padding: 3px 4px; vertical-align: top; }
    tr.first td { border-top: 1px solid #ddd; }
    .foot { margin-top: 14px; font-size: 8pt; color: #555; }
    .test { position: fixed; bottom: -20px; right: 0; color: #8a1c1c; font-size: 8pt; }
</style>
</head>
<body>
@if ($synthetic)<div class="test">InternMatch test data - not an official record</div>@endif
<div class="head">
    <img src="{{ $seal }}" alt="">
    <h1>{{ $title }}</h1>
    <p>University of Mindanao Tagum College</p>
    <p>{{ $program }}, {{ $batch }}, version {{ $version }}, {{ count($students) }} {{ count($students) === 1 ? 'student' : 'students' }}</p>
</div>
@if ($changes)
    <h2>Changes since the approved list</h2>
    <table>
        <tr><th style="width:26%">Student</th><th style="width:14%">Change</th><th style="width:30%">Before</th><th style="width:30%">Now</th></tr>
        @foreach ($changes as $c)
            <tr class="first"><td>{{ $c['student'] }}</td><td>{{ ucfirst($c['type']) }}</td><td>{{ implode(', ', $c['from']) ?: '—' }}</td><td>{{ implode(', ', $c['to']) ?: '—' }}</td></tr>
        @endforeach
    </table>
    <h2>Full list</h2>
@endif
{{-- Tables of 60 students each: one very long table needs too much memory. --}}
@foreach (array_chunk($students, 60, true) as $part)
<table>
    @if ($rotation)
        <thead><tr><th style="width:5%">No.</th><th style="width:24%">Student</th><th style="width:12%">ID number</th><th style="width:59%">Companies, dates and supervisor</th></tr></thead>
        <tbody>
        @foreach ($part as $i => $s)
            <tr class="first"><td>{{ $i + 1 }}</td><td>{{ $s['student'] }}</td><td>{{ $s['student_number'] }}</td><td>@foreach ($s['places'] as $p){{ $p['company'] }}, {{ $date($p['starts_on']) }} to {{ $date($p['ends_on']) }}{{ $p['supervisor'] ? ', '.$p['supervisor'] : '' }}@if (! $loop->last)<br>@endif @endforeach</td></tr>
        @endforeach
        </tbody>
    @else
        <thead><tr><th style="width:4%">No.</th><th style="width:22%">Student</th><th style="width:11%">ID number</th><th style="width:28%">Company</th><th style="width:10%">Start</th><th style="width:10%">End</th><th style="width:15%">Supervisor</th></tr></thead>
        <tbody>
        @foreach ($part as $i => $s)
            @php($p = $s['places'][0])
            <tr class="first"><td>{{ $i + 1 }}</td><td>{{ $s['student'] }}</td><td>{{ $s['student_number'] }}</td><td>{{ $p['company'] }}</td><td>{{ $date($p['starts_on']) }}</td><td>{{ $date($p['ends_on']) }}</td><td>{{ $p['supervisor'] ?? '—' }}</td></tr>
        @endforeach
        </tbody>
    @endif
</table>
@endforeach
<p class="foot">Made by InternMatch from the saved placements. Sent by {{ $sender }} on {{ $sentAt }}. The Dean's approval is on the approval slip of this list.</p>
</body>
</html>
