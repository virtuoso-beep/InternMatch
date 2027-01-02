<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Attendance statuses: pending (waiting for the supervisor), verified (Approved), flagged (Rejected by the supervisor),
 * returned (sent back to the student by the coordinator) and disputed (the student disagrees with a rejection; the
 * coordinator decides). Additive only: existing records keep their status.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement("ALTER TABLE time_logs MODIFY status ENUM('pending', 'verified', 'flagged', 'returned', 'disputed') NOT NULL DEFAULT 'pending'");
        Schema::table('time_logs', function (Blueprint $table) {
            $table->text('dispute_reason')->nullable()->after('notes');
            $table->timestamp('disputed_at')->nullable()->after('dispute_reason');
        });
    }

    public function down(): void
    {
        Schema::table('time_logs', function (Blueprint $table) {
            $table->dropColumn(['dispute_reason', 'disputed_at']);
        });
        // The enum is narrowed again only when no record uses the new statuses, so nothing is lost.
        if (! DB::table('time_logs')->whereIn('status', ['returned', 'disputed'])->exists()) {
            DB::statement("ALTER TABLE time_logs MODIFY status ENUM('pending', 'verified', 'flagged') NOT NULL DEFAULT 'pending'");
        }
    }
};
