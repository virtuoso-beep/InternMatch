<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Features each program switches on for itself (report schedule, health clearances, rotation areas),
 * the per-student clearance status, the areas an intern has covered, and the student's resume and certificates.
 * Additive only: every new column is nullable and nothing existing changes.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('program_terms', function (Blueprint $table) {
            $table->json('program_features')->nullable()->after('monitoring_rules');
        });
        Schema::table('student_enrollments', function (Blueprint $table) {
            // Only "cleared" or "pending" per check, with who set it and when. No health details are stored.
            $table->json('clearances')->nullable();
        });
        Schema::table('placements', function (Blueprint $table) {
            $table->json('rotation_areas_done')->nullable();
        });
        Schema::table('user_profiles', function (Blueprint $table) {
            $table->string('resume_path')->nullable();
            $table->timestamp('resume_uploaded_at')->nullable();
            $table->json('certificates')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('user_profiles', fn (Blueprint $table) => $table->dropColumn(['resume_path', 'resume_uploaded_at', 'certificates']));
        Schema::table('placements', fn (Blueprint $table) => $table->dropColumn('rotation_areas_done'));
        Schema::table('student_enrollments', fn (Blueprint $table) => $table->dropColumn('clearances'));
        Schema::table('program_terms', fn (Blueprint $table) => $table->dropColumn('program_features'));
    }
};
