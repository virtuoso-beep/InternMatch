<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Programs placed by station rotation (BSCRIM) have their own model: 'rotation'; every earlier run is 'main'. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ranker_runs', fn (Blueprint $table) => $table->string('program_group', 20)->default('main'));
    }

    public function down(): void
    {
        Schema::table('ranker_runs', fn (Blueprint $table) => $table->dropColumn('program_group'));
    }
};
