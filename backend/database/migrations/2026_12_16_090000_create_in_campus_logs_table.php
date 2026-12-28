<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * In-campus training hours (the batch's UM Training phase, e.g. BSCRIM at UM Tagum College before deployment).
 * The student logs each day; the coordinator approves. Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('in_campus_logs', function (Blueprint $table) {
            $table->id();
            $table->foreignId('student_enrollment_id')->constrained()->cascadeOnDelete();
            $table->date('work_date');
            $table->unsignedSmallInteger('minutes');
            $table->text('activity');
            $table->string('status', 20)->default('pending'); // pending | approved | returned
            $table->text('review_note')->nullable();
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('reviewed_at')->nullable();
            $table->boolean('is_synthetic')->default(false);
            $table->timestamps();
            $table->unique(['student_enrollment_id', 'work_date']);
            $table->index(['status', 'is_synthetic']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('in_campus_logs');
    }
};
