<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Files on a dean approval: the placement list file, supporting files, the dean's signed copy, a corrected file sent
 * after a return, and the file a signed or corrected copy replaced (kept, never deleted). Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('dean_approval_files', function (Blueprint $table) {
            $table->id();
            $table->foreignId('dean_approval_id')->constrained()->cascadeOnDelete();
            $table->foreignId('document_id')->constrained()->restrictOnDelete();
            $table->string('kind', 20); // list | supporting | signed | corrected | replaced
            $table->foreignId('uploaded_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });
        Schema::table('dean_approvals', function (Blueprint $table) {
            $table->foreignId('resent_as')->nullable()->after('status')->constrained('dean_approvals')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('dean_approvals', function (Blueprint $table) {
            $table->dropConstrainedForeignId('resent_as');
        });
        Schema::dropIfExists('dean_approval_files');
    }
};
