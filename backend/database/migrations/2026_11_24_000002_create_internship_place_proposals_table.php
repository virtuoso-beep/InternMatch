<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Additive: a student proposes a company that is not yet a host establishment for their internship. The
 * coordinator approves, declines or asks for more information. Approval does not place the student: the usual
 * rules still apply (host establishment, valid agreement covering the program, an open slot, placement approval).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('internship_place_proposals', function (Blueprint $table) {
            $table->id();
            $table->foreignId('student_enrollment_id')->constrained()->cascadeOnDelete();
            $table->string('company_name');
            $table->string('address');
            $table->string('city', 120);
            $table->string('contact_name')->nullable();
            $table->string('contact_email')->nullable();
            $table->string('contact_phone', 40)->nullable();
            $table->text('role_description');
            $table->text('how_found')->nullable();
            $table->string('attachment_disk', 20)->nullable();
            $table->string('attachment_path')->nullable();
            $table->string('attachment_name')->nullable();
            $table->string('status', 20)->default('submitted')->index(); // submitted, needs_info, approved, declined, withdrawn
            $table->text('coordinator_note')->nullable();
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('reviewed_at')->nullable();
            $table->foreignId('host_establishment_id')->nullable()->constrained()->nullOnDelete();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('internship_place_proposals');
    }
};
