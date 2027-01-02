<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * In-campus training (e.g. the BSCRIM in-campus practicum at UM Tagum College): every student must attend, so the
 * company is never an opening, a recommendation or a placement choice. Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('host_establishments', function (Blueprint $table) {
            $table->boolean('in_campus')->default(false)->after('is_active');
        });
    }

    public function down(): void
    {
        Schema::table('host_establishments', function (Blueprint $table) {
            $table->dropColumn('in_campus');
        });
    }
};
