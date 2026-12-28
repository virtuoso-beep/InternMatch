<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// How a setup link reached the person: "email" (sent by the system) or "hand" (copied by the coordinator and
// given in person, because e-mail does not arrive). Only an e-mailed link proves the e-mail address works.
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('account_activations', function (Blueprint $table) {
            $table->string('delivery', 10)->default('email')->after('issued_by');
        });
    }

    public function down(): void
    {
        Schema::table('account_activations', function (Blueprint $table) {
            $table->dropColumn('delivery');
        });
    }
};
