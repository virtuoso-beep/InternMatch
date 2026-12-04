<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Coordinator monitoring log: weekly meetings with interns and visits to the company. New table only. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('monitoring_visits', function (Blueprint $table) {
            $table->id();
            $table->foreignId('placement_id')->constrained()->cascadeOnDelete();
            $table->string('kind', 20); // visit | meeting
            $table->date('held_on');
            $table->string('mode', 20)->nullable(); // in_person | online
            $table->text('notes')->nullable();
            $table->foreignId('recorded_by')->nullable()->constrained('users')->nullOnDelete();
            $table->boolean('is_synthetic')->default(false)->index();
            $table->timestamps();
            $table->index(['placement_id', 'held_on']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('monitoring_visits');
    }
};
