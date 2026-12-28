<?php

namespace App\Http\Controllers;

use App\Enums\Role;
use App\Models\User;
use App\Services\AccountActivation;
use App\Services\Audit;
use App\Services\StudentAccountImport;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Student profiles → Add student: one student typed in by the coordinator. It goes through exactly the same checks
 * and saving as one row of the student import (6-digit Student ID, names, e-mail, year level, the chosen open term),
 * so both ways give the same result. A new student gets the e-mail with the link to set their password.
 */
class ManualStudentController extends Controller
{
    public function store(Request $request)
    {
        abort_unless(in_array($request->user()->role, [Role::Coordinator, Role::Admin], true), 403);
        $data = $request->validate([
            'program_id' => ['required', 'integer'], 'academic_term_id' => ['required', 'integer'],
            'student_id' => ['required', 'string', 'max:20'], 'first_name' => ['required', 'string', 'max:100'],
            // Middle initial only: one letter, with or without the period (saved as "E.").
            'middle_name' => ['nullable', 'string', 'regex:/^\p{L}\.?$/u'], 'last_name' => ['required', 'string', 'max:100'],
            'email' => ['nullable', 'email', 'max:255'], 'year_level' => ['required', 'integer', 'min:1', 'max:99'],
            'student_address' => ['nullable', 'string', 'max:255'],
        ], ['middle_name.regex' => 'Type the middle initial only (one letter, for example E).']);
        if (filled($data['middle_name'] ?? null)) {
            $data['middle_name'] = mb_strtoupper(mb_substr($data['middle_name'], 0, 1)).'.';
        }
        $row = ['kind' => 'student', 'source' => 'Added by hand'] + array_intersect_key($data, array_flip(['student_id', 'first_name', 'middle_name', 'last_name', 'email', 'year_level', 'student_address']));
        $toActivate = [];
        $status = DB::transaction(function () use ($request, $data, $row, &$toActivate) {
            $preview = StudentAccountImport::inspect($request->user(), ['program_id' => (int) $data['program_id'], 'academic_term_id' => (int) $data['academic_term_id'], 'rows' => [$row]]);
            $entry = $preview['rows'][0];
            if ($entry['errors']) {
                throw ValidationException::withMessages(['student_id' => array_values(array_unique($entry['errors']))]);
            }
            if (($entry['action'] ?? '') === 'duplicate') {
                throw ValidationException::withMessages(['student_id' => 'This student is already enrolled in this program and term.']);
            }
            $status = StudentAccountImport::save($request->user(), ['program_id' => (int) $data['program_id'], 'academic_term_id' => (int) $data['academic_term_id']], $entry, $toActivate);
            Audit::record($request->user(), 'student.added_by_hand', $request->user(), ['student_id' => $data['student_id'], 'academic_term_id' => (int) $data['academic_term_id'], 'result' => $status], (int) $data['program_id']);

            return $status;
        });
        $sent = 0;
        foreach ($toActivate as $item) {
            try {
                AccountActivation::issue($request->user(), User::findOrFail($item['activate_user_id']));
                $sent++;
            } catch (\Throwable) {
                // The student is saved; the link can be re-sent from Student profiles.
            }
        }

        return response()->json(['status' => $status, 'activation_sent' => $sent > 0], 201);
    }
}
