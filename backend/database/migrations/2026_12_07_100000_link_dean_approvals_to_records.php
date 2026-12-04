<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Dean approvals linked to the real record: an agreement, an endorsement letter, or a semester's placement list.
 * Additive. Endorsement letters get a Dean status; letters recorded before this change keep counting (approved).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('dean_approvals', function (Blueprint $table) {
            $table->foreignId('moa_id')->nullable()->after('student_enrollment_id')->constrained()->nullOnDelete();
            $table->foreignId('endorsement_id')->nullable()->after('moa_id')->constrained()->cascadeOnDelete();
            $table->foreignId('academic_term_id')->nullable()->after('endorsement_id')->constrained()->nullOnDelete();
            $table->json('placement_ids')->nullable()->after('academic_term_id');
        });
        Schema::table('endorsements', function (Blueprint $table) {
            $table->string('dean_status', 20)->default('approved');
        });
    }

    public function down(): void
    {
        Schema::table('endorsements', fn (Blueprint $table) => $table->dropColumn('dean_status'));
        Schema::table('dean_approvals', function (Blueprint $table) {
            $table->dropConstrainedForeignId('moa_id');
            $table->dropConstrainedForeignId('endorsement_id');
            $table->dropConstrainedForeignId('academic_term_id');
            $table->dropColumn('placement_ids');
        });
    }
};
