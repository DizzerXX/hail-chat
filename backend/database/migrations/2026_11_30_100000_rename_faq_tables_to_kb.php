<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class () extends Migration {
    /** old table => new table */
    private const TABLES = [
        'faqs' => 'kb_articles',
        'faq_groups' => 'kb_article_groups',
        'faq_categories' => 'kb_categories',
        'faq_documents' => 'kb_documents',
        'conversation_faq_views' => 'conversation_kb_views',
        'faq_queries' => 'kb_queries',
    ];

    /** new table => [old column => new column] */
    private const COLUMNS = [
        'kb_documents' => ['faq_group_id' => 'kb_article_group_id'],
        'conversation_kb_views' => ['faq_id' => 'kb_article_id'],
        'kb_queries' => ['matched_faq_id' => 'matched_kb_article_id'],
    ];

    public function up(): void
    {
        foreach (self::TABLES as $old => $new) {
            Schema::rename($old, $new);
        }

        foreach (self::COLUMNS as $table => $columns) {
            Schema::table($table, function (Blueprint $t) use ($columns) {
                foreach ($columns as $old => $new) {
                    $t->renameColumn($old, $new);
                }
            });
        }
    }

    public function down(): void
    {
        foreach (self::COLUMNS as $table => $columns) {
            Schema::table($table, function (Blueprint $t) use ($columns) {
                foreach ($columns as $old => $new) {
                    $t->renameColumn($new, $old);
                }
            });
        }

        foreach (array_reverse(self::TABLES, true) as $old => $new) {
            Schema::rename($new, $old);
        }
    }
};
