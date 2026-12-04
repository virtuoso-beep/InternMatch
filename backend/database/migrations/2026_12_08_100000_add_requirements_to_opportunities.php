<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Company requirements on an opportunity: a student who does not meet them is not recommended. Additive only. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('opportunities', function (Blueprint $table) {
            $table->text('qualifications')->nullable()->after('tasks');
            $table->unsignedTinyInteger('min_year_level')->nullable()->after('qualifications');
            $table->boolean('requires_cleared_requirements')->default(false)->after('min_year_level');
        });
    }

    public function down(): void
    {
        Schema::table('opportunities', function (Blueprint $table) {
            $table->dropColumn(['qualifications', 'min_year_level', 'requires_cleared_requirements']);
        });
    }
};
