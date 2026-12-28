<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Additive: a batch (program in a semester) can be turned off so no new students are added to it. Existing batches stay on. */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('program_terms', 'is_active')) {
            Schema::table('program_terms', function (Blueprint $table) {
                $table->boolean('is_active')->default(true)->after('academic_term_id');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('program_terms', 'is_active')) {
            Schema::table('program_terms', fn (Blueprint $table) => $table->dropColumn('is_active'));
        }
    }
};
