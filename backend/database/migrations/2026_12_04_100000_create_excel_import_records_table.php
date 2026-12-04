<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * What each import added (students, enrollments, accounts, companies, agreements, opportunities), so an import made by
 * mistake can be undone. Additive: a new table and two new columns; nothing existing changes.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('excel_import_records', function (Blueprint $table) {
            $table->id();
            $table->uuid('excel_import_id');
            $table->string('model', 120);
            $table->unsignedBigInteger('record_id');
            $table->timestamp('created_at')->nullable();
            $table->foreign('excel_import_id')->references('id')->on('excel_imports')->cascadeOnDelete();
            $table->index(['excel_import_id', 'model']);
        });
        Schema::table('excel_imports', function (Blueprint $table) {
            $table->timestamp('undone_at')->nullable();
            $table->json('undo_result')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('excel_imports', function (Blueprint $table) {
            $table->dropColumn(['undone_at', 'undo_result']);
        });
        Schema::dropIfExists('excel_import_records');
    }
};
