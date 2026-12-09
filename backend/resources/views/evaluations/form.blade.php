@php
    /*
     * The official UM evaluation forms, laid out as printed (long bond paper):
     *   F-13050-010 Rev. #5 Individual Practicum Evaluation (HTE supervisor rates the intern)
     *   F-13050-026 Rev. #5 Host Training Establishment (HTE) Evaluation (intern / coordinator rates the company)
     * Every value is escaped by Blade; dompdf runs with remote resources and PHP disabled.
     */
    $criteria = $item->evaluationRubric->criteria;
    $num = function ($value) {
        if ($value === null || $value === '') {
            return '';
        }
        $value = (float) $value;

        return floor($value) == $value ? (string) (int) $value : rtrim(rtrim(number_format($value, 2, '.', ''), '0'), '.');
    };
    $check = '<span class="tick">&#10003;</span>';
@endphp
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{{ $hte ? 'F-13050-026 HTE Evaluation' : 'F-13050-010 Individual Practicum Evaluation' }} - {{ $context['student_name'] }}</title>
<style>
    @page { margin: 0.45in 0.55in 0.5in 0.55in; }
    body { font-family: Helvetica, Arial, sans-serif; font-size: 10.5pt; color: #111; margin: 0; }
    .tick { font-family: "DejaVu Sans", sans-serif; font-size: 11pt; }
    .serif { font-family: "Times New Roman", Times, serif; }
    table { border-collapse: collapse; }
    .fill { border-bottom: 1px solid #111; padding: 0 4px; white-space: nowrap; font-family: "DejaVu Sans", sans-serif; font-size: 9pt; color: #0b2a6b; }
    .label { white-space: nowrap; padding-right: 4px; }
    .footer { position: fixed; bottom: -0.2in; left: 0; right: 0; font-size: 8.5pt; }
    .test { position: fixed; bottom: -0.2in; right: 0; font-size: 7.5pt; color: #8a1c1c; }
    .written { font-family: "DejaVu Sans", sans-serif; font-size: 9pt; color: #0b2a6b; }

    /* F-13050-026 */
    .h26 td { vertical-align: top; }
    .rule-thick { border-top: 3px double #111; height: 0; margin: 6px 0 10px; }
    .rule-thin { border-top: 1.5px solid #111; height: 0; margin: 8px 0 6px; }
    .grid26 { width: 100%; border: 1.5px solid #111; }
    .grid26 td { border: 1px solid #111; padding: 1px 5px; font-size: 9.5pt; height: 14px; }
    .grid26 td.n { width: 34px; text-align: center; padding: 1px 0; }
    .grid26 tr.head td { font-weight: bold; }
    .grid26 tr.head td.n { font-weight: bold; }
    .grid26 td.item { padding-left: 30px; text-indent: -16px; }
    .lines div { border-bottom: 1px solid #111; height: 18px; margin: 0 0 0 16px; }

    /* F-13050-010 */
    .box { border: 1.5px solid #111; }
    .grid10 { width: 100%; border: 1.5px solid #111; }
    .grid10 td { border: 1px solid #111; vertical-align: top; text-align: center; padding: 3px 4px; }
    .grid10 td.title { font-weight: bold; font-size: 10pt; vertical-align: middle; height: 30px; }
    .grid10 td.desc { font-style: italic; font-size: 9pt; line-height: 1.2; height: 96px; }
    .grid10 td.rate { text-align: left; font-style: italic; font-weight: bold; height: 22px; font-size: 10pt; }
    .section { font-weight: bold; font-size: 11pt; margin: 8px 0 3px; }
</style>
</head>
<body>
@if ($hte)
    {{-- ============== F-13050-026 Host Training Establishment (HTE) Evaluation ============== --}}
    <table class="h26" style="width:100%;">
        <tr>
            <td style="width:30%; text-align:center; padding-top:6px;">
                <table style="margin:0 auto;"><tr>
                    <td style="vertical-align:middle;"><img src="{{ $seal }}" style="width:52px; height:52px;" alt=""></td>
                    <td style="vertical-align:middle; padding-left:2px;" class="serif"><span style="font-size:40pt; font-weight:bold; letter-spacing:-1px;">UM</span></td>
                </tr></table>
                <div class="serif" style="font-size:7pt; font-weight:bold; margin-top:-4px;">The University of Mindanao</div>
            </td>
            <td style="width:2px; border-left:1.5px solid #111;"></td>
            <td style="padding-left:12px;">
                <div class="serif" style="font-size:21pt; font-weight:bold; letter-spacing:0.5px;">ACADEMIC AFFAIRS OFFICE</div>
                <div style="font-size:11pt; margin-top:2px;">[ ] Main &nbsp;&nbsp; [{!! $check !!}] Branch <span style="border-bottom:1px solid #111; padding:0 30px 0 6px;" class="written">{{ $context['branch'] }}</span></div>
                <div style="font-size:11.5pt; font-weight:bold; margin-top:8px; letter-spacing:0.3px;">HOST TRAINING ESTABLISHMENT (HTE) EVALUATION</div>
                <div style="font-size:10.5pt;">(By Students &amp; Coordinator)</div>
            </td>
        </tr>
    </table>
    <div class="rule-thick"></div>

    <table style="width:100%; margin-bottom:7px;"><tr>
        <td class="label">Name of Student-Trainee/Coordinator:</td><td class="fill" style="width:100%;">{{ $item->evaluator->name ?? $context['student_name'] }}</td>
    </tr></table>
    <table style="width:100%; margin-bottom:7px;"><tr>
        <td class="label">Subject:</td><td class="fill" style="width:18%;">{{ $details['subject'] }}</td>
        <td class="label" style="padding-left:6px;">Program:</td><td class="fill" style="width:20%;">{{ $context['program_code'] }}</td>
        <td class="label" style="padding-left:6px;">College:</td><td class="fill" style="width:48%;">{{ $context['college'] }}</td>
    </tr></table>
    <table style="width:100%; margin-bottom:7px;"><tr>
        <td class="label">Name of Host Training Establishment <i>(HTE)</i>:</td><td class="fill" style="width:100%;">{{ $context['hte_name'] }}</td>
    </tr></table>
    <table style="width:100%; margin-bottom:7px;"><tr>
        <td class="label">Address of HTE:</td><td class="fill" style="width:100%;">{{ $context['hte_address'] }}</td>
    </tr></table>
    <table style="width:100%; margin-bottom:7px;"><tr>
        <td class="label">Company Department:</td><td class="fill" style="width:100%;">{{ $details['company_department'] }}</td>
    </tr></table>
    <table style="width:100%;"><tr>
        <td class="label">Duration of Training <i>(Inclusive Dates)</i>:</td><td class="fill" style="width:58%;">{{ $details['duration'] }}</td>
        <td class="label" style="padding-left:6px;">No. of Hours:</td><td class="fill" style="width:20%;">{{ $details['hours'] }}</td>
    </tr></table>
    <div class="rule-thin"></div>

    <div style="font-style:italic; font-size:10pt; margin:2px 0 8px;">Direction: Check the column corresponding to your choice/response. Please do not leave any item unanswered.</div>
    <table style="width:100%; font-style:italic; font-size:10pt; margin-bottom:6px;"><tr>
        <td>5 - Very Strongly Agree</td><td>4 - Strongly Agree</td><td>3 - Neither Agree nor Disagree</td><td>2 - Disagree</td><td>1 - Strongly Disagree</td>
    </tr></table>

    @php
        $groups = [
            'The Supervisor' => 'The Supervisor',
            'Facilities' => 'The company OJT Designated Facilities/Laboratories/Offices/work stations',
            'The Company' => 'The Company',
        ];
    @endphp
    <table class="grid26">
        @foreach ($groups as $key => $heading)
            <tr class="head">
                <td>{{ $heading }}</td>
                @foreach ([5, 4, 3, 2, 1] as $value)<td class="n">{{ $value }}</td>@endforeach
            </tr>
            @foreach ($criteria->filter(fn ($c) => str_starts_with($c->name, $key.' ')) as $criterion)
                @php
                    $text = substr($criterion->name, strlen($key) + 1);
                    $score = $scores->get($criterion->id);
                    $text = str_replace(' - Excellence;', "\n- Excellence;", $text);
                @endphp
                <tr>
                    <td class="item">@foreach (explode("\n", $text) as $i => $part)@if ($i)<br><i style="padding-left:16px;">{{ $part }}</i>@else{{ $part }}@endif @endforeach</td>
                    @foreach ([5, 4, 3, 2, 1] as $value)
                        <td class="n">@if ($score !== null && (int) round($score) === $value){!! $check !!}@endif</td>
                    @endforeach
                </tr>
            @endforeach
        @endforeach
    </table>

    <div style="margin:10px 0 2px;">Comments/Suggestions/Recommendations:</div>
    <div class="lines" style="position:relative;">
        @php $words = wordwrap((string) $item->comments, 95, "\n", true); $commentLines = $item->comments ? explode("\n", $words) : []; @endphp
        @for ($line = 0; $line < max(5, count($commentLines)); $line++)
            <div><span class="written">{{ $commentLines[$line] ?? '' }}</span></div>
        @endfor
    </div>

    <div class="footer"><div style="border-top:3px double #111; margin-bottom:6px;"></div>F-13050-026/ Rev. #5/ Effectivity: July 23, 2021</div>
@else
    {{-- ============== F-13050-010 Individual Practicum Evaluation ============== --}}
    @php
        $part = function (string $name) {
            preg_match('/^(III|II|I)\. ([^:]+): (.*)$/', $name, $m);

            return ['title' => $m[2] ?? $name, 'detail' => $m[3] ?? ''];
        };
        $general = $criteria->filter(fn ($c) => str_starts_with($c->name, 'II. '))->values();
        $values = $criteria->filter(fn ($c) => str_starts_with($c->name, 'III. '))->values();
        $sectionOne = $criteria->first(fn ($c) => str_starts_with($c->name, 'I. '));
        $tasks = array_values($details['tasks'] ?? []);
    @endphp
    <table style="width:100%; margin-bottom:6px;"><tr>
        <td class="box" style="width:31%; text-align:center; padding:6px 4px 4px;">
            <table style="margin:0 auto;"><tr>
                <td style="vertical-align:middle;"><img src="{{ $seal }}" style="width:50px; height:50px;" alt=""></td>
                <td style="vertical-align:middle; padding-left:2px;" class="serif"><span style="font-size:40pt; font-weight:bold; letter-spacing:-1px;">UM</span></td>
            </tr></table>
            <div class="serif" style="font-size:7.5pt; font-weight:bold;">The University of Mindanao</div>
        </td>
        <td style="width:1%;"></td>
        <td class="box" style="text-align:center; padding:0;">
            <div class="serif" style="font-size:24pt; font-weight:bold; transform:scaleX(0.8); letter-spacing:-0.5px; padding-top:6px;">ACADEMIC AFFAIRS OFFICE</div>
            <div style="font-size:11pt; padding-bottom:4px;">[ ] Main &nbsp;&nbsp; [{!! $check !!}] Branch <span style="border-bottom:1px solid #111; padding:0 30px 0 6px;" class="written">{{ $context['branch'] }}</span></div>
            <div style="border-top:1.5px solid #111; font-weight:bold; font-size:10.5pt; padding:3px 0;">INDIVIDUAL PRACTICUM EVALUATION</div>
        </td>
    </tr></table>

    <div class="box" style="padding:10px 14px 8px;">
        <table style="width:100%; margin-bottom:7px;"><tr>
            <td class="label">Name:</td><td class="fill" style="width:34%;">{{ $context['student_name'] }}</td>
            <td class="label" style="padding-left:8px;">College:</td><td class="fill" style="width:44%;">{{ $context['college'] }}</td>
            <td class="label" style="padding-left:8px;">Program:</td><td class="fill" style="width:12%;">{{ $context['program_code'] }}</td>
        </tr></table>
        <table style="width:100%; margin-bottom:7px;"><tr>
            <td class="label">Course:</td><td class="fill" style="width:34%;">{{ $details['course'] }}</td>
            <td class="label" style="padding-left:8px;">Semester:</td><td class="fill" style="width:30%;">{{ $details['semester'] }}</td>
            <td class="label" style="padding-left:8px;">School Year:</td><td class="fill" style="width:20%;">{{ $details['school_year'] }}</td>
        </tr></table>
        <table style="width:100%; margin-bottom:4px;"><tr>
            <td class="label">Host Training Establishment (HTE):</td><td class="fill" style="width:30%;">{{ $context['hte_name'] }}</td>
            <td class="label" style="padding-left:8px;">Department:</td><td class="fill" style="width:52%; font-size:8.5pt;">{{ $details['department'] }}</td>
        </tr></table>
        <div style="border-top:1.5px solid #111; margin:6px 0 8px;"></div>

        <table style="width:100%; font-size:8.1pt;"><tr><td style="white-space:nowrap; width:1%; padding-right:4px;">Rating Scale:</td><td style="white-space:nowrap;"><i>5 - Very High Competent &nbsp; 4 - Highly Competent &nbsp; 3 - Moderately Competent &nbsp; 2 - Less Competent &nbsp; 1 - Not Yet Competent</i></td></tr></table>

        <div class="section">I. &nbsp;CAREER-SPECIFIC COMPETENCIES</div>
        <table style="width:100%;">
            <tr><td></td><td></td><td style="width:16%; text-align:center; font-size:9.5pt;">No. of Hours</td><td style="width:20%; text-align:center; font-size:9.5pt;">Evaluation Rating</td></tr>
            @for ($line = 0; $line < 7; $line++)
                @php $row = $tasks[$line] ?? null; @endphp
                <tr>
                    <td style="width:22px; padding:3px 0 0 16px;">{{ $line + 1 }}.</td>
                    <td class="fill" style="padding-top:3px;">{{ $row['task'] ?? '' }}</td>
                    <td style="padding:3px 8px 0;"><div class="fill" style="text-align:center;">{{ $num($row['hours'] ?? null) }}&nbsp;</div></td>
                    <td style="padding:3px 8px 0;"><div class="fill" style="text-align:center;">{{ $num($row['rating'] ?? null) }}&nbsp;</div></td>
                </tr>
            @endfor
        </table>
        @if (! $tasks && $sectionOne && $scores->get($sectionOne->id) !== null)
            <div style="font-size:8.5pt; margin:3px 0 0 38px;" class="written">Rating for Section I: {{ $num($scores->get($sectionOne->id)) }}</div>
        @endif

        <div class="section" style="margin-top:12px;">II. &nbsp;GENERAL COMPETENCIES</div>
        <table class="grid10" style="margin-left:2%; width:98%;">
            <tr>@foreach ($general as $c)<td class="title">{{ $part($c->name)['title'] }}</td>@endforeach</tr>
            <tr>@foreach ($general as $c)<td class="desc">{{ $part($c->name)['detail'] }}</td>@endforeach</tr>
            <tr>@foreach ($general as $c)<td class="rate">Rate: <span class="written" style="font-style:normal;">{{ $num($scores->get($c->id)) }}</span></td>@endforeach</tr>
        </table>

        <div class="section" style="margin-top:12px;">III. &nbsp;DEMONSTRATION OF UNIVERSITY CORE VALUES</div>
        <table class="grid10">
            <tr>@foreach ($values as $c)
                @php preg_match('/^(.*?) \((.*)\)$/', $part($c->name)['title'], $t); @endphp
                <td class="title" style="font-weight:normal;"><b>{{ $t[1] ?? $part($c->name)['title'] }}</b><br>({{ $t[2] ?? '' }})</td>
            @endforeach</tr>
            <tr>@foreach ($values as $c)<td class="desc" style="text-align:left; height:100px;">{{ $part($c->name)['detail'] }}</td>@endforeach</tr>
            <tr>@foreach ($values as $c)<td class="rate">Rate: <span class="written" style="font-style:normal;">{{ $num($scores->get($c->id)) }}</span></td>@endforeach</tr>
        </table>

        @php $words = wordwrap((string) $item->comments, 88, "\n", true); $commentLines = $item->comments ? explode("\n", $words) : []; @endphp
        <table style="width:100%; margin-top:12px;">
            @for ($line = 0; $line < max(2, count($commentLines)); $line++)
                <tr>
                    <td style="width:100px; font-weight:bold; padding-top:4px;">{{ $line === 0 ? 'COMMENTS:' : '' }}</td>
                    <td class="fill" style="padding-top:4px; white-space:normal;">{{ $commentLines[$line] ?? '' }}&nbsp;</td>
                </tr>
            @endfor
        </table>

        <table style="width:100%; margin-top:24px;"><tr>
            <td class="label" style="vertical-align:bottom;">HTE Supervisor:</td>
            <td style="width:34%; text-align:center; vertical-align:bottom;">@if (! empty($details['supervisor_signature']))<img src="{{ $details['supervisor_signature'] }}" alt="" style="height:40px; max-width:100%; margin-bottom:-12px;">@endif<div class="fill">{{ $details['hte_supervisor'] }}&nbsp;</div><div style="font-size:8.5pt; white-space:nowrap;">(Signature Above Printed Name)</div></td>
            <td class="label" style="vertical-align:bottom; padding-left:14px;">UM OJT Coordinator:</td>
            <td style="width:34%; text-align:center; vertical-align:bottom;">@if (! empty($details['coordinator_signature']))<img src="{{ $details['coordinator_signature'] }}" alt="" style="height:40px; max-width:100%; margin-bottom:-12px;">@endif<div class="fill">{{ $details['coordinator'] }}&nbsp;</div><div style="font-size:8.5pt; white-space:nowrap;">(Signature Above Printed Name)</div></td>
        </tr></table>
    </div>
    <div class="footer">F-13050-010/ Rev. #5/ Effectivity: February 5, 2025</div>
@endif
@if ($synthetic)
    <div class="test">InternMatch test data - not an official record</div>
@endif
</body>
</html>
