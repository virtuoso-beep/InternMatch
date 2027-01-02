<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Additive: a judgment can be set aside (kept, but not counted), and a training run says where its labels came from. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('placement_judgments', function (Blueprint $table) {
            $table->timestamp('set_aside_at')->nullable();
            $table->string('set_aside_reason')->nullable();
        });
        Schema::table('ranker_runs', function (Blueprint $table) {
            $table->string('label_source', 20)->default('judgments');
        });
    }

    public function down(): void
    {
        Schema::table('placement_judgments', fn (Blueprint $table) => $table->dropColumn(['set_aside_at', 'set_aside_reason']));
        Schema::table('ranker_runs', fn (Blueprint $table) => $table->dropColumn('label_source'));
    }
};
