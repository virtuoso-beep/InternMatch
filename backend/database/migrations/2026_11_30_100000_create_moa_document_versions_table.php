<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Earlier files of an agreement. When the coordinator replaces an agreement's file, the file it had until then is
 * listed here (who replaced it and when), so nothing is lost. Additive: no existing table or row changes.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('moa_document_versions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('moa_id')->constrained()->cascadeOnDelete();
            $table->foreignId('document_id')->constrained()->cascadeOnDelete();
            $table->foreignId('replaced_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('replaced_at');
            $table->timestamps();
            $table->index(['moa_id', 'replaced_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('moa_document_versions');
    }
};
