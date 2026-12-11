<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Station rotation per batch (program term), used by the programs in config('internmatch.rotation.programs') (BSCRIM):
 * stations, platoons, which platoon is at which station each week, and each intern's platoon. Additive; nothing existing changes.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('rotation_stations', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_term_id')->constrained()->cascadeOnDelete();
            $table->string('code', 20);
            $table->string('name', 150)->nullable();
            $table->string('note', 150)->nullable();
            // Sub-locations by sex, e.g. TCJ: {"male": "Tagum City Jail - Male Dormitory", "female": "Tagum City Jail - Female Dormitory"}.
            $table->json('locations')->nullable();
            $table->unsignedSmallInteger('sort')->default(0);
            $table->timestamps();
            $table->unique(['program_term_id', 'code']);
        });
        Schema::create('rotation_platoons', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_term_id')->constrained()->cascadeOnDelete();
            $table->string('name', 40);
            $table->unsignedSmallInteger('sort')->default(0);
            $table->timestamps();
            $table->unique(['program_term_id', 'name']);
        });
        Schema::create('rotation_assignments', function (Blueprint $table) {
            $table->id();
            $table->foreignId('program_term_id')->constrained()->cascadeOnDelete();
            $table->unsignedSmallInteger('cycle')->default(1);
            $table->date('week_starts_on');
            $table->foreignId('rotation_platoon_id')->constrained()->cascadeOnDelete();
            $table->foreignId('rotation_station_id')->constrained()->cascadeOnDelete();
            $table->timestamps();
            $table->unique(['program_term_id', 'week_starts_on', 'rotation_platoon_id'], 'rotation_week_platoon_unique');
            $table->unique(['program_term_id', 'week_starts_on', 'rotation_station_id'], 'rotation_week_station_unique');
        });
        // Sex as recorded by the school (Male / Female); used for sex-appropriate facilities such as the jail dormitories.
        Schema::table('students', function (Blueprint $table) {
            $table->string('sex', 6)->nullable()->after('student_number');
        });
        Schema::table('student_enrollments', function (Blueprint $table) {
            $table->foreignId('rotation_platoon_id')->nullable()->after('program_term_id')->constrained()->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('student_enrollments', function (Blueprint $table) {
            $table->dropConstrainedForeignId('rotation_platoon_id');
        });
        Schema::table('students', function (Blueprint $table) {
            $table->dropColumn('sex');
        });
        Schema::dropIfExists('rotation_assignments');
        Schema::dropIfExists('rotation_platoons');
        Schema::dropIfExists('rotation_stations');
    }
};
