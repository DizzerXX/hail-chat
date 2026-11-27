<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class () extends Migration {
    public function up(): void
    {
        Schema::create('conversation_faq_views', function (Blueprint $table) {
            $table->foreignId('conversation_id')->constrained()->cascadeOnDelete();
            $table->foreignId('faq_id')->constrained()->cascadeOnDelete();
            $table->timestamp('viewed_at', 6);
            $table->primary(['conversation_id', 'faq_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('conversation_faq_views');
    }
};
