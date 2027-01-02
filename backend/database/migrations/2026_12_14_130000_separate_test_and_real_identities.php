<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Test data and real data are separate worlds: an e-mail address and a Student ID are unique within the real records
 * and within the test records, so a test account and a real account can use the same ones without clashing.
 * No row is changed; only the two uniqueness rules are replaced (approved 2026-12-14).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique('users_email_unique');
            $table->unique(['email', 'is_synthetic'], 'users_email_environment_unique');
        });
        Schema::table('students', function (Blueprint $table) {
            $table->dropUnique('students_student_number_unique');
            $table->unique(['student_number', 'is_synthetic'], 'students_number_environment_unique');
        });
    }

    public function down(): void
    {
        // Only possible while no e-mail or Student ID is used in both worlds.
        foreach (['users' => 'email', 'students' => 'student_number'] as $table => $column) {
            abort_if(DB::table($table)->select($column)->groupBy($column)->havingRaw('COUNT(*) > 1')->exists(), 500,
                "Cannot restore the single unique rule on {$table}.{$column}: the same value is used by a test and a real record.");
        }
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique('users_email_environment_unique');
            $table->unique('email');
        });
        Schema::table('students', function (Blueprint $table) {
            $table->dropUnique('students_number_environment_unique');
            $table->unique('student_number');
        });
    }
};
