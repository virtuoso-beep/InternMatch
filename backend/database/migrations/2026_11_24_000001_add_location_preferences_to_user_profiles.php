<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Additive: a student's internship location preferences. How far they can travel (km from home; null means
 * anywhere) and up to three preferred cities. The earlier free-text preferred_internship_location column is
 * kept untouched and still shown until the student picks places.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('user_profiles', function (Blueprint $table) {
            $table->unsignedTinyInteger('preferred_distance_km')->nullable()->after('preferred_internship_location');
            $table->json('preferred_cities')->nullable()->after('preferred_distance_km');
        });
    }

    public function down(): void
    {
        Schema::table('user_profiles', function (Blueprint $table) {
            $table->dropColumn(['preferred_distance_km', 'preferred_cities']);
        });
    }
};
