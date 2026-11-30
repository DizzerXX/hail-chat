<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class () extends Migration {
    public function up(): void
    {
        Schema::table('kb_article_groups', function (Blueprint $table) {
            $table->string('audience', 20)->default('customer');
            $table->index('audience', 'kb_article_groups_audience_index');
        });
    }

    public function down(): void
    {
        Schema::table('kb_article_groups', function (Blueprint $table) {
            $table->dropIndex('kb_article_groups_audience_index');
            $table->dropColumn('audience');
        });
    }
};
