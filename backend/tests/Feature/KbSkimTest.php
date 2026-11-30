<?php

namespace Tests\Feature;

use App\Enums\WebhookEvent;
use App\Events\ConversationUpdated;
use App\Models\Agent;
use App\Models\Webhook;
use App\Models\Conversation;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use App\Models\KbQuery;
use App\Models\Inbox;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KbSkimTest extends TestCase
{
    use RefreshDatabase;

    private Inbox $inbox;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
        $this->inbox = Inbox::factory()->create(['bot_enabled' => false]);
    }

    private function start(array $extra = [], ?Inbox $inbox = null)
    {
        $inbox ??= $this->inbox;

        return $this->postJson("/api/v1/public/inboxes/{$inbox->slug}/conversations", array_merge([
            'message' => 'I need help',
            'meta' => ['page' => 'https://example.com/pricing'],
        ], $extra));
    }

    private function viewedIds(string $uuid): array
    {
        return Conversation::where('uuid', $uuid)->firstOrFail()
            ->viewedKbArticles()->pluck('kb_articles.id')->all();
    }

    public function test_valid_viewed_ids_are_stored_in_order(): void
    {
        [$a, $b, $c] = KbArticle::factory()->count(3)->create();

        $uuid = $this->start(['viewed_kb_article_ids' => [$c->id, $a->id, $b->id, $c->id]])
            ->assertCreated()->json('data.uuid');

        $this->assertSame([$c->id, $a->id, $b->id], $this->viewedIds($uuid));
        $this->assertNotNull(
            Conversation::where('uuid', $uuid)->first()->viewedKbArticles()->first()->pivot->viewed_at,
        );
    }

    public function test_unknown_unapproved_and_other_inbox_ids_are_dropped_and_chat_starts(): void
    {
        $ok = KbArticle::factory()->create();
        $draft = KbArticle::factory()->draft()->create();
        $other = KbArticle::factory()->create();
        KbArticleGroup::where('translation_group', $other->translation_group)
            ->update(['inbox_id' => Inbox::factory()->create()->id]);

        $uuid = $this->start(['viewed_kb_article_ids' => [999999, $draft->id, $other->id, $ok->id]])
            ->assertCreated()->json('data.uuid');

        $this->assertSame([$ok->id], $this->viewedIds($uuid));
    }

    public function test_kb_searches_are_trimmed_deduplicated_and_stored(): void
    {
        $uuid = $this->start(['kb_searches' => ['  Refund ', 'refund', 'a', '   ', 'Password reset']])
            ->assertCreated()->json('data.uuid');

        $meta = Conversation::where('uuid', $uuid)->firstOrFail()->meta;

        $this->assertSame(['Refund', 'Password reset'], $meta['kb_searches']);
        $this->assertSame('https://example.com/pricing', $meta['page']);
    }

    public function test_search_terms_beyond_twenty_are_truncated_not_rejected(): void
    {
        $terms = array_map(fn ($i) => "term $i", range(1, 20));
        $uuid = $this->start(['kb_searches' => $terms])->assertCreated()->json('data.uuid');

        $this->assertCount(20, Conversation::where('uuid', $uuid)->first()->meta['kb_searches']);
        $uuid = $this->start(['kb_searches' => [...$terms, 'term 21', 'term 22']])
            ->assertCreated()->json('data.uuid');
        $this->assertSame($terms, Conversation::where('uuid', $uuid)->first()->meta['kb_searches']);
    }

    public function test_sixty_viewed_ids_start_the_chat_and_store_fifty(): void
    {
        $ids = KbArticle::factory()->count(60)->create()->pluck('id')->all();

        $uuid = $this->start(['viewed_kb_article_ids' => $ids])->assertCreated()->json('data.uuid');

        $this->assertSame(array_slice($ids, 0, 50), $this->viewedIds($uuid));
    }

    public function test_chat_start_with_1001_viewed_ids_is_422(): void
    {
        $this->start(['viewed_kb_article_ids' => range(1, 1001)])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('viewed_kb_article_ids');
    }

    public function test_chat_start_with_1001_searches_is_422(): void
    {
        $this->start(['kb_searches' => array_map(fn ($i) => "t$i", range(1, 1001))])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('kb_searches');
    }

    public function test_1000_ids_still_start_and_truncate_to_fifty(): void
    {
        $real = KbArticle::factory()->count(60)->create()->pluck('id')->all();
        $ids = array_merge($real, range(1_000_000, 1_000_000 + 939));
        $this->assertCount(1000, $ids);

        $uuid = $this->start(['viewed_kb_article_ids' => $ids])->assertCreated()->json('data.uuid');

        $this->assertSame(array_slice($real, 0, 50), $this->viewedIds($uuid));
    }

    public function test_a_forged_flood_of_viewed_ids_is_sliced_before_the_query(): void
    {
        $early = KbArticle::factory()->create();
        $late = KbArticle::factory()->create();

        // The most the request cap allows (1000 ids); the pre-slice to 200 is what
        // is under test. The real articles sit at index 0 and 300, so only the first
        // survives the slice.
        $ids = range(1_000_000, 1_000_997);
        array_splice($ids, 300, 0, [$late->id]);
        array_unshift($ids, $early->id);

        // Count only the forged ids that reach the kb_articles query (the inbox id binds too).
        $bound = [];
        DB::listen(function ($query) use (&$bound) {
            if (str_contains($query->sql, 'from "kb_articles"') && str_contains($query->sql, '"id" in')) {
                $bound[] = count(array_filter($query->bindings, fn ($b) => is_int($b) && $b >= 1_000_000));
            }
        });

        $uuid = $this->start(['viewed_kb_article_ids' => $ids])->assertCreated()->json('data.uuid');

        $this->assertNotEmpty($bound);
        $this->assertLessThanOrEqual(200, max($bound));
        $this->assertSame([$early->id], $this->viewedIds($uuid));
    }

    public function test_client_supplied_meta_kb_searches_is_replaced_by_the_cleaned_list(): void
    {
        $uuid = $this->start([
            'meta' => ['page' => 'p', 'kb_searches' => ['<raw>', 'x']],
            'kb_searches' => [' real '],
        ])->assertCreated()->json('data.uuid');

        $this->assertSame(['real'], Conversation::where('uuid', $uuid)->first()->meta['kb_searches']);

        $uuid = $this->start(['meta' => ['kb_searches' => ['<raw>']]])->assertCreated()->json('data.uuid');
        $this->assertArrayNotHasKey('kb_searches', Conversation::where('uuid', $uuid)->first()->meta ?? []);
    }

    public function test_kb_searches_do_not_create_kb_queries(): void
    {
        $this->start(['kb_searches' => ['refund policy']])->assertCreated();

        $this->assertSame(0, KbQuery::count());
    }

    public function test_no_skim_data_leaves_meta_untouched(): void
    {
        $uuid = $this->start()->assertCreated()->json('data.uuid');

        $this->assertSame(['page' => 'https://example.com/pricing'], Conversation::where('uuid', $uuid)->first()->meta);
    }

    public function test_viewed_kb_articles_and_searches_not_exposed_on_public_show(): void
    {
        $article = KbArticle::factory()->create();

        $created = $this->start(['viewed_kb_article_ids' => [$article->id], 'kb_searches' => ['refund']])->assertCreated();
        $uuid = $created->json('data.uuid');

        $created->assertJsonMissingPath('data.viewed_kb_articles')->assertJsonMissingPath('data.kb_searches');
        $this->assertArrayNotHasKey('kb_searches', $created->json('data.meta'));

        $this->getJson("/api/v1/public/conversations/{$uuid}")
            ->assertOk()
            ->assertJsonMissingPath('data.viewed_kb_articles')
            ->assertJsonMissingPath('data.kb_searches')
            ->assertJsonMissingPath('data.meta.kb_searches');
    }

    public function test_viewed_kb_articles_and_searches_exposed_to_agent(): void
    {
        [$a, $b] = KbArticle::factory()->count(2)->create();
        $uuid = $this->start(['viewed_kb_article_ids' => [$b->id, $a->id], 'kb_searches' => ['refund']])
            ->assertCreated()->json('data.uuid');

        $user = User::factory()->for(Role::where('name', 'admin')->firstOrFail())->create();
        Agent::factory()->for($user)->create();
        Sanctum::actingAs($user);

        $this->getJson("/api/v1/agent/conversations/{$uuid}")
            ->assertOk()
            ->assertJsonPath('data.viewed_kb_articles', [
                ['id' => $b->id, 'question' => $b->question, 'answer' => $b->answer],
                ['id' => $a->id, 'question' => $a->question, 'answer' => $a->answer],
            ])
            ->assertJsonPath('data.kb_searches', ['refund']);
    }

    private function agentWithConversation(): array
    {
        $article = KbArticle::factory()->create();
        $uuid = $this->start(['viewed_kb_article_ids' => [$article->id], 'kb_searches' => ['refund']])
            ->assertCreated()->json('data.uuid');
        $user = User::factory()->for(Role::where('name', 'admin')->firstOrFail())->create();
        Agent::factory()->for($user)->create();

        return [$user, Conversation::where('uuid', $uuid)->firstOrFail()];
    }

    public function test_agent_close_webhook_payload_has_no_visitor_kb_article_activity(): void
    {
        Http::fake(['sink.test/*' => Http::response(['ok' => true])]);
        Webhook::factory()->create(['url' => 'https://sink.test/hook', 'events' => [WebhookEvent::ConversationClosed->value]]);
        [$user, $conversation] = $this->agentWithConversation();
        Sanctum::actingAs($user);

        $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/close")->assertOk();

        $sent = 0;
        Http::assertSent(function ($request) use (&$sent) {
            $sent++;
            $body = $request->body();
            $this->assertStringNotContainsString('kb_searches', $body);
            $this->assertStringNotContainsString('viewed_kb_articles', $body);

            return true;
        });
        $this->assertGreaterThan(0, $sent);
    }

    public function test_broadcast_payload_built_during_an_agent_request_has_no_visitor_kb_article_activity(): void
    {
        [$user, $conversation] = $this->agentWithConversation();
        Sanctum::actingAs($user);

        $payload = (new ConversationUpdated($conversation))->broadcastWith();

        $this->assertArrayNotHasKey('viewed_kb_articles', $payload['conversation']);
        $this->assertArrayNotHasKey('kb_searches', $payload['conversation']);
        $this->assertArrayNotHasKey('kb_searches', $payload['conversation']['meta'] ?? []);
    }
}
