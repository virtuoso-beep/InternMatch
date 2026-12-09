<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Monday formation attendance (BSCRIM only): one row per intern per Monday. Additive; nothing existing changes. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('formation_attendances', function (Blueprint $table) {
            $table->id();
            $table->foreignId('student_enrollment_id')->constrained()->cascadeOnDelete();
            $table->date('held_on');
            $table->string('status', 16);
            $table->string('note', 255)->nullable();
            $table->foreignId('recorded_by')->nullable()->constrained('users')->nullOnDelete();
            $table->boolean('is_synthetic')->default(false);
            $table->timestamps();
            $table->unique(['student_enrollment_id', 'held_on']);
            $table->index('held_on');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('formation_attendances');
    }
};
