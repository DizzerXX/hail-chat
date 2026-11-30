<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class () extends Migration {
    public function up(): void
    {
        Schema::create('kb_access_keys', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('key_prefix', 8);
            $table->string('key_hash', 64);
            $table->jsonb('allowed_origins');
            $table->timestamp('last_used_at')->nullable();
            $table->timestamp('revoked_at')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->unique('key_hash', 'kb_access_keys_key_hash_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('kb_access_keys');
    }
};
