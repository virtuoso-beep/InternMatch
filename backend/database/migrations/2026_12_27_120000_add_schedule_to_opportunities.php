<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Working days and daily hours of an opportunity (FR-04). All optional: an opportunity without them stays valid. Additive only. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('opportunities', function (Blueprint $table) {
            $table->json('work_days')->nullable()->after('ends_on');
            $table->time('daily_start')->nullable()->after('work_days');
            $table->time('daily_end')->nullable()->after('daily_start');
        });
    }

    public function down(): void
    {
        Schema::table('opportunities', function (Blueprint $table) {
            $table->dropColumn(['work_days', 'daily_start', 'daily_end']);
        });
    }
};
