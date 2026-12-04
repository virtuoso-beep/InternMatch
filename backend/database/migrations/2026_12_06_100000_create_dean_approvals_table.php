<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Requests the practicum coordinator sends to the dean for approval (an extension, moving a student, a student not
 * continuing, a placement list, an agreement, an endorsement letter, or anything else). Additive: a new table.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('dean_approvals', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_id')->constrained()->restrictOnDelete();
            $table->foreignId('requested_by')->constrained('users')->restrictOnDelete();
            $table->string('type', 30);
            $table->string('title', 200);
            $table->text('details');
            $table->foreignId('student_enrollment_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignId('document_id')->nullable()->constrained()->nullOnDelete();
            $table->string('status', 20)->default('pending');
            $table->foreignId('decided_by')->nullable()->constrained('users')->nullOnDelete();
            $table->text('dean_note')->nullable();
            $table->timestamp('decided_at')->nullable();
            $table->boolean('is_synthetic')->default(false);
            $table->timestamps();
            $table->index(['program_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('dean_approvals');
    }
};
