<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Saved signatures of deans, HTE supervisors and practicum coordinators. The image is stored encrypted on the private
 * disk; a row is never changed or deleted once used, so a signed document keeps the exact signature it was signed with.
 * Replacing a signature adds a new row and marks the old one replaced.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('user_signatures', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->string('path');
            $table->char('sha256', 64);
            $table->timestamp('replaced_at')->nullable();
            $table->timestamps();
            $table->index(['user_id', 'replaced_at']);
        });
        Schema::table('dean_approvals', function (Blueprint $table) {
            $table->foreignId('dean_signature_id')->nullable()->after('decided_at')->constrained('user_signatures')->restrictOnDelete();
        });
        Schema::table('placement_list_submissions', function (Blueprint $table) {
            $table->foreignId('reviewer_signature_id')->nullable()->after('reviewed_at')->constrained('user_signatures')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('placement_list_submissions', function (Blueprint $table) {
            $table->dropConstrainedForeignId('reviewer_signature_id');
        });
        Schema::table('dean_approvals', function (Blueprint $table) {
            $table->dropConstrainedForeignId('dean_signature_id');
        });
        Schema::dropIfExists('user_signatures');
    }
};
