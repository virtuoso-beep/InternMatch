<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A term whose exact first and last days are not known is shown with months and the year only, for example
 * "AY 2025–2026 · 2nd Semester (Jan – May 2026)". Additive; existing terms keep their full dates.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('academic_terms', 'dates_approximate')) {
            Schema::table('academic_terms', function (Blueprint $table) {
                $table->boolean('dates_approximate')->default(false)->after('ends_on');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('academic_terms', 'dates_approximate')) {
            Schema::table('academic_terms', function (Blueprint $table) {
                $table->dropColumn('dates_approximate');
            });
        }
    }
};
