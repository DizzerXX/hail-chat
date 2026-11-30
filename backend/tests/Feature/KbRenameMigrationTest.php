<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class KbRenameMigrationTest extends TestCase
{
    use RefreshDatabase;

    private function migrations(): array
    {
        return [
            require database_path('migrations/2026_11_30_100000_rename_faq_tables_to_kb.php'),
            require database_path('migrations/2026_11_30_100100_rename_faq_permissions_events_and_meta.php'),
        ];
    }

    /** Back to the Phase 3 shape: undo the newest migration first. */
    private function down(): void
    {
        [$tables, $values] = $this->migrations();
        $values->down();
        $tables->down();
    }

    private function up(): void
    {
        [$tables, $values] = $this->migrations();
        $tables->up();
        $values->up();
    }

    /** @return array<string, mixed> ids of the seeded rows */
    private function seedOldShape(): array
    {
        $uuid = (string) Str::uuid();
        $docUuid = (string) Str::uuid();

        $categoryId = DB::table('faq_categories')->insertGetId(['names' => json_encode(['en' => 'Billing']), 'created_at' => now(), 'updated_at' => now()]);
        $groupId = DB::table('faq_groups')->insertGetId([
            'translation_group' => $uuid, 'category_id' => $categoryId, 'slug' => 'pay-bill',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $faqId = DB::table('faqs')->insertGetId([
            'translation_group' => $uuid, 'language' => 'en', 'question' => 'How do I pay?', 'answer' => 'Online.',
            'status' => 'approved', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $docId = DB::table('faq_documents')->insertGetId([
            'uuid' => $docUuid, 'faq_group_id' => $groupId, 'version' => 1, 'disk' => 'local', 'path' => 'x/y.pdf',
            'name' => 'y.pdf', 'mime_type' => 'application/pdf', 'size' => 10, 'created_at' => now(), 'updated_at' => now(),
        ]);

        $conversationId = DB::table('conversations')->insertGetId($this->conversationRow([
            'faq_searches' => ['reset password'],
            'other' => 'kept',
        ]));
        DB::table('conversation_faq_views')->insert(['conversation_id' => $conversationId, 'faq_id' => $faqId, 'viewed_at' => now()]);
        DB::table('faq_queries')->insert([
            'conversation_id' => $conversationId, 'query_text' => 'pay', 'language' => 'en',
            'matched_faq_id' => $faqId, 'created_at' => now(),
        ]);

        $roleId = DB::table('roles')->insertGetId(['name' => 'kbtest', 'created_at' => now(), 'updated_at' => now()]);
        $permManage = DB::table('permissions')->where('name', 'faqs.manage')->value('id')
            ?? DB::table('permissions')->insertGetId(['name' => 'faqs.manage', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('permission_role')->insert(['permission_id' => $permManage, 'role_id' => $roleId]);
        DB::table('permissions')->where('name', 'faqs.view')->exists()
            || DB::table('permissions')->insert(['name' => 'faqs.view', 'created_at' => now(), 'updated_at' => now()]);

        $webhookId = DB::table('webhooks')->insertGetId([
            'name' => 'hook', 'url' => 'https://example.test/h', 'secret' => 's',
            'events' => json_encode(['message.created', 'faq.document_downloaded', 'faq.missed']),
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return compact('uuid', 'docUuid', 'categoryId', 'groupId', 'faqId', 'docId', 'conversationId', 'roleId', 'permManage', 'webhookId');
    }

    private function conversationRow(array $meta): array
    {
        $inboxId = DB::table('inboxes')->insertGetId([
            'name' => 'Inbox', 'slug' => 'inbox-'.Str::random(6), 'created_at' => now(), 'updated_at' => now(),
        ]);

        return [
            'uuid' => (string) Str::uuid(), 'inbox_id' => $inboxId,
            'meta' => json_encode($meta), 'created_at' => now(), 'updated_at' => now(),
        ];
    }

    public function test_up_keeps_every_row_and_rewrites_stored_values_and_down_restores(): void
    {
        $this->down();
        $ids = $this->seedOldShape();
        $this->up();

        // Tables and columns carry the new names; FKs still join.
        $this->assertFalse(Schema::hasTable('faqs'));
        $this->assertFalse(Schema::hasTable('faq_groups'));
        $this->assertTrue(Schema::hasColumn('kb_documents', 'kb_article_group_id'));
        $this->assertTrue(Schema::hasColumn('conversation_kb_views', 'kb_article_id'));
        $this->assertTrue(Schema::hasColumn('kb_queries', 'matched_kb_article_id'));

        $this->assertSame('How do I pay?', DB::table('kb_articles')->where('id', $ids['faqId'])->value('question'));
        $this->assertSame(1, DB::table('kb_categories')->where('id', $ids['categoryId'])->count());
        $joined = DB::table('kb_articles')
            ->join('kb_article_groups', 'kb_article_groups.translation_group', '=', 'kb_articles.translation_group')
            ->join('kb_categories', 'kb_categories.id', '=', 'kb_article_groups.category_id')
            ->join('kb_documents', 'kb_documents.kb_article_group_id', '=', 'kb_article_groups.id')
            ->join('conversation_kb_views', 'conversation_kb_views.kb_article_id', '=', 'kb_articles.id')
            ->join('kb_queries', 'kb_queries.matched_kb_article_id', '=', 'kb_articles.id')
            ->where('kb_articles.id', $ids['faqId'])
            ->count();
        $this->assertSame(1, $joined);
        $this->assertSame($ids['docUuid'], DB::table('kb_documents')->where('id', $ids['docId'])->value('uuid'));

        // Permissions renamed in place; the role keeps its assignment.
        $this->assertSame($ids['permManage'], DB::table('permissions')->where('name', 'kb.manage')->value('id'));
        $this->assertTrue(DB::table('permissions')->where('name', 'kb.view')->exists());
        $this->assertFalse(DB::table('permissions')->whereIn('name', ['faqs.manage', 'faqs.view'])->exists());
        $this->assertTrue(DB::table('permission_role')
            ->where('role_id', $ids['roleId'])->where('permission_id', $ids['permManage'])->exists());

        // Webhook subscriptions follow the event rename.
        $events = json_decode(DB::table('webhooks')->where('id', $ids['webhookId'])->value('events'), true);
        $this->assertSame(['message.created', 'kb.document_downloaded', 'kb.missed'], $events);

        // Conversation meta key moved, value intact, other keys kept.
        $meta = json_decode(DB::table('conversations')->where('id', $ids['conversationId'])->value('meta'), true);
        $this->assertSame(['reset password'], $meta['kb_searches']);
        $this->assertArrayNotHasKey('faq_searches', $meta);
        $this->assertSame('kept', $meta['other']);

        // Down restores the Phase 3 names and values.
        $this->down();

        $this->assertTrue(Schema::hasTable('faqs'));
        $this->assertFalse(Schema::hasTable('kb_articles'));
        $this->assertTrue(Schema::hasColumn('faq_documents', 'faq_group_id'));
        $this->assertTrue(Schema::hasColumn('conversation_faq_views', 'faq_id'));
        $this->assertTrue(Schema::hasColumn('faq_queries', 'matched_faq_id'));
        $this->assertSame(1, DB::table('faq_queries')->where('matched_faq_id', $ids['faqId'])->count());
        $this->assertTrue(DB::table('permissions')->where('name', 'faqs.manage')->exists());
        $this->assertFalse(DB::table('permissions')->where('name', 'kb.manage')->exists());
        $events = json_decode(DB::table('webhooks')->where('id', $ids['webhookId'])->value('events'), true);
        $this->assertSame(['message.created', 'faq.document_downloaded', 'faq.missed'], $events);
        $meta = json_decode(DB::table('conversations')->where('id', $ids['conversationId'])->value('meta'), true);
        $this->assertSame(['reset password'], $meta['faq_searches']);
        $this->assertArrayNotHasKey('kb_searches', $meta);

        // Leave the schema in its migrated shape for later tests.
        $this->up();
        $this->assertTrue(Schema::hasTable('kb_articles'));
    }
}
