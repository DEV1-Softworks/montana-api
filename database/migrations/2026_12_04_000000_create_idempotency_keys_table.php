<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('idempotency_keys', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            // SHA-256 of the Idempotency-Key header. Hashing keeps the column
            // short and compares keys exactly (case-sensitively) on any
            // database collation.
            $table->char('key_hash', 64);
            // SHA-256 of the method, path and body the key was first used for.
            $table->char('fingerprint', 64);
            // Null while the first request is still running.
            $table->unsignedSmallInteger('response_status')->nullable();
            $table->longText('response_body')->nullable();
            $table->string('response_content_type')->nullable();
            $table->timestamps();

            $table->unique(['user_id', 'key_hash']);
            $table->index('created_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('idempotency_keys');
    }
};
