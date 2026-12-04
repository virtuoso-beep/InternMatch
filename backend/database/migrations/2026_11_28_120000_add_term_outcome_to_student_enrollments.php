<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * What happened to a student who was not placed when a term ended (Student profiles → History):
 * moved to another term by the coordinator (the new enrollment is linked both ways), or not continuing (graduated,
 * dropped, stopped), with the coordinator's reason. Additive and nullable: existing enrollments are unchanged.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('student_enrollments', function (Blueprint $table) {
            if (! Schema::hasColumn('student_enrollments', 'term_outcome')) {
                $table->string('term_outcome', 30)->nullable()->after('status'); // moved | not_continuing
                $table->text('term_outcome_reason')->nullable()->after('term_outcome');
                $table->timestamp('term_outcome_at')->nullable()->after('term_outcome_reason');
                $table->foreignId('term_outcome_by')->nullable()->after('term_outcome_at')->constrained('users')->nullOnDelete();
                $table->foreignId('moved_to_enrollment_id')->nullable()->after('term_outcome_by')->constrained('student_enrollments')->nullOnDelete();
                $table->foreignId('moved_from_enrollment_id')->nullable()->after('moved_to_enrollment_id')->constrained('student_enrollments')->nullOnDelete();
            }
        });
    }

    public function down(): void
    {
        Schema::table('student_enrollments', function (Blueprint $table) {
            if (Schema::hasColumn('student_enrollments', 'term_outcome')) {
                $table->dropConstrainedForeignId('moved_from_enrollment_id');
                $table->dropConstrainedForeignId('moved_to_enrollment_id');
                $table->dropConstrainedForeignId('term_outcome_by');
                $table->dropColumn(['term_outcome', 'term_outcome_reason', 'term_outcome_at']);
            }
        });
    }
};
