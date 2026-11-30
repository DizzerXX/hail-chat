<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class () extends Migration {
    public function up(): void
    {
        Schema::table('kb_article_groups', function (Blueprint $table) {
            $table->jsonb('pending_translations')->default('{}');
        });
    }

    public function down(): void
    {
        Schema::table('kb_article_groups', function (Blueprint $table) {
            $table->dropColumn('pending_translations');
        });
    }
};
