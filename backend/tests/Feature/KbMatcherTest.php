<?php

namespace Tests\Feature;

use App\Enums\KbArticleStatus;
use App\Models\Conversation;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use App\Models\Inbox;
use App\Services\Kb\KbMatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class KbMatcherTest extends TestCase
{
    use RefreshDatabase;

    public function test_bot_ignores_unapproved_kb_article(): void
    {
        $conversation = Conversation::factory()->create();
        KbArticle::factory()->create(['keywords' => ['refund'], 'status' => KbArticleStatus::InReview]);

        $this->assertNull(app(KbMatcher::class)->match('refund please', 'ms', $conversation));
    }

    public function test_bot_ignores_other_inbox_kb_article(): void
    {
        $conversation = Conversation::factory()->create();
        $article = KbArticle::factory()->create(['keywords' => ['refund']]);
        KbArticleGroup::where('translation_group', $article->translation_group)
            ->update(['inbox_id' => Inbox::factory()->create()->id]);

        $this->assertNull(app(KbMatcher::class)->match('refund please', 'ms', $conversation));
    }

    public function test_bot_serves_kb_article_scoped_to_conversation_inbox(): void
    {
        $conversation = Conversation::factory()->create();
        $article = KbArticle::factory()->create(['keywords' => ['refund']]);
        KbArticleGroup::where('translation_group', $article->translation_group)
            ->update(['inbox_id' => $conversation->inbox_id]);

        $this->assertTrue($article->is(app(KbMatcher::class)->match('refund please', 'ms', $conversation)));
    }

    public function test_without_conversation_only_unscoped_groups_match(): void
    {
        $scoped = KbArticle::factory()->create(['keywords' => ['refund']]);
        KbArticleGroup::where('translation_group', $scoped->translation_group)
            ->update(['inbox_id' => Inbox::factory()->create()->id]);
        $open = KbArticle::factory()->create(['keywords' => ['shipping']]);

        $matcher = app(KbMatcher::class);

        $this->assertNull($matcher->match('refund please', 'ms'));
        $this->assertTrue($open->is($matcher->match('shipping info', 'ms')));
    }

    public function test_fallback_language_still_requires_approved(): void
    {
        $conversation = Conversation::factory()->create();
        KbArticle::factory()->english()->create(['keywords' => ['refund'], 'status' => KbArticleStatus::Draft]);

        $this->assertNull(app(KbMatcher::class)->match('refund please', 'ms', $conversation));
    }
}
