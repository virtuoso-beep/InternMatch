<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The students on a final placement list are kept with it, so a student placed after the Dean approved is noticed.
 * Lists sent before this (an uploaded file only) keep these columns empty and work as before.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('placement_list_submissions', function (Blueprint $table) {
            $table->unsignedInteger('student_count')->nullable()->after('file_size');
            $table->json('items')->nullable()->after('student_count');
            $table->json('changes')->nullable()->after('items');
            $table->json('checks')->nullable()->after('changes');
        });
    }

    public function down(): void
    {
        Schema::table('placement_list_submissions', fn (Blueprint $table) => $table->dropColumn(['student_count', 'items', 'changes', 'checks']));
    }
};
