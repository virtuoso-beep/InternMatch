<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Final placement list: the coordinator uploads the list for a program and batch (academic term); the dean approves
 * it or returns it with remarks. Each resubmission is a new version; earlier versions are kept. New table only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('placement_list_submissions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_id')->constrained()->restrictOnDelete();
            $table->foreignId('academic_term_id')->constrained()->restrictOnDelete();
            $table->unsignedInteger('version');
            $table->string('disk', 40)->default('local');
            $table->string('file_path');
            $table->string('original_filename');
            $table->string('mime_type', 150);
            $table->unsignedBigInteger('file_size');
            $table->text('coordinator_notes')->nullable();
            $table->enum('status', ['pending', 'approved', 'returned'])->default('pending');
            $table->foreignId('submitted_by')->constrained('users')->restrictOnDelete();
            $table->timestamp('submitted_at');
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('reviewed_at')->nullable();
            $table->text('dean_remarks')->nullable();
            $table->boolean('is_synthetic')->default(false)->index();
            $table->timestamps();
            $table->unique(['program_id', 'academic_term_id', 'version', 'is_synthetic'], 'placement_list_version_unique');
            $table->index(['program_id', 'academic_term_id', 'status'], 'placement_list_batch_status_index');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('placement_list_submissions');
    }
};
