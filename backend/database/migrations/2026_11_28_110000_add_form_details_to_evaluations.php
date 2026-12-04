<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The blanks printed on the official UM forms that are not ratings: F-13050-010's course, semester, school year,
 * department, the career-specific task lines (task, hours, rating) and the signatories; F-13050-026's subject,
 * company department, inclusive dates and number of hours. Additive and nullable: older evaluations keep working.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('evaluations', 'form_details')) {
            Schema::table('evaluations', function (Blueprint $table) {
                $table->json('form_details')->nullable()->after('comments');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('evaluations', 'form_details')) {
            Schema::table('evaluations', function (Blueprint $table) {
                $table->dropColumn('form_details');
            });
        }
    }
};
