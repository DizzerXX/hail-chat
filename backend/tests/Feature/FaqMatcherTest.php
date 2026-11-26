<?php

namespace Tests\Feature;

use App\Enums\FaqStatus;
use App\Models\Conversation;
use App\Models\Faq;
use App\Models\FaqGroup;
use App\Models\Inbox;
use App\Services\Faq\FaqMatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class FaqMatcherTest extends TestCase
{
    use RefreshDatabase;

    public function test_bot_ignores_unapproved_faq(): void
    {
        $conversation = Conversation::factory()->create();
        Faq::factory()->create(['keywords' => ['refund'], 'status' => FaqStatus::InReview]);

        $this->assertNull(app(FaqMatcher::class)->match('refund please', 'ms', $conversation));
    }

    public function test_bot_ignores_other_inbox_faq(): void
    {
        $conversation = Conversation::factory()->create();
        $faq = Faq::factory()->create(['keywords' => ['refund']]);
        FaqGroup::where('translation_group', $faq->translation_group)
            ->update(['inbox_id' => Inbox::factory()->create()->id]);

        $this->assertNull(app(FaqMatcher::class)->match('refund please', 'ms', $conversation));
    }

    public function test_bot_serves_faq_scoped_to_conversation_inbox(): void
    {
        $conversation = Conversation::factory()->create();
        $faq = Faq::factory()->create(['keywords' => ['refund']]);
        FaqGroup::where('translation_group', $faq->translation_group)
            ->update(['inbox_id' => $conversation->inbox_id]);

        $this->assertTrue($faq->is(app(FaqMatcher::class)->match('refund please', 'ms', $conversation)));
    }

    public function test_without_conversation_only_unscoped_groups_match(): void
    {
        $scoped = Faq::factory()->create(['keywords' => ['refund']]);
        FaqGroup::where('translation_group', $scoped->translation_group)
            ->update(['inbox_id' => Inbox::factory()->create()->id]);
        $open = Faq::factory()->create(['keywords' => ['shipping']]);

        $matcher = app(FaqMatcher::class);

        $this->assertNull($matcher->match('refund please', 'ms'));
        $this->assertTrue($open->is($matcher->match('shipping info', 'ms')));
    }

    public function test_fallback_language_still_requires_approved(): void
    {
        $conversation = Conversation::factory()->create();
        Faq::factory()->english()->create(['keywords' => ['refund'], 'status' => FaqStatus::Draft]);

        $this->assertNull(app(FaqMatcher::class)->match('refund please', 'ms', $conversation));
    }
}
