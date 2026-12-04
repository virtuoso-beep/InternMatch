<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Chat: one-on-one and group conversations next to the existing internship conversations, members of a group,
 * replies and attachments. Additive: existing conversations become type "internship" and keep their messages; the
 * enrollment column only becomes optional (direct and group chats have no enrollment).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('conversations', function (Blueprint $table) {
            $table->string('type', 20)->default('internship')->after('context_key');
            $table->string('name', 120)->nullable()->after('type');
            $table->foreignId('created_by')->nullable()->after('name')->constrained('users')->nullOnDelete();
            $table->unsignedBigInteger('student_enrollment_id')->nullable()->change();
        });
        Schema::create('conversation_members', function (Blueprint $table) {
            $table->id();
            $table->foreignId('conversation_id')->constrained()->cascadeOnDelete();
            $table->foreignId('user_id')->constrained()->restrictOnDelete();
            $table->boolean('is_admin')->default(false);
            $table->foreignId('added_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('joined_at')->nullable();
            $table->timestamp('left_at')->nullable();
            $table->unique(['conversation_id', 'user_id']);
            $table->index(['user_id', 'left_at']);
        });
        Schema::table('chat_messages', function (Blueprint $table) {
            $table->string('kind', 10)->default('text')->after('client_id');
            $table->foreignId('reply_to_id')->nullable()->after('kind')->constrained('chat_messages')->nullOnDelete();
            $table->foreignId('document_id')->nullable()->after('reply_to_id')->constrained('documents')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('chat_messages', function (Blueprint $table) {
            $table->dropConstrainedForeignId('document_id');
            $table->dropConstrainedForeignId('reply_to_id');
            $table->dropColumn('kind');
        });
        Schema::dropIfExists('conversation_members');
        Schema::table('conversations', function (Blueprint $table) {
            $table->dropConstrainedForeignId('created_by');
            $table->dropColumn(['type', 'name']);
        });
    }
};
