<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('host_establishments', function (Blueprint $table) {
            // Who the company accepts: null = all students, 'male' = male students only, 'female' = female students only.
            $table->string('accepts_sex', 6)->nullable()->after('in_campus');
        });
    }

    public function down(): void
    {
        Schema::table('host_establishments', function (Blueprint $table) {
            $table->dropColumn('accepts_sex');
        });
    }
};
