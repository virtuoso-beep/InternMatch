<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Test-data flag on stored documents and requirement approvals, so placeholder files and approvals made for
 * synthetic students are marked as test data like the records they belong to. Additive; existing rows stay real.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['documents', 'requirement_reviews'] as $table) {
            if (! Schema::hasColumn($table, 'is_synthetic')) {
                Schema::table($table, fn (Blueprint $t) => $t->boolean('is_synthetic')->default(false)->index());
            }
        }
    }

    public function down(): void
    {
        foreach (['documents', 'requirement_reviews'] as $table) {
            if (Schema::hasColumn($table, 'is_synthetic')) {
                Schema::table($table, fn (Blueprint $t) => $t->dropColumn('is_synthetic'));
            }
        }
    }
};
