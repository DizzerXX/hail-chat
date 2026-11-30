<?php

namespace Tests\Feature;

use App\Enums\KbArticleStatus;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use App\Models\Inbox;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class KbVisibilityScopeTest extends TestCase
{
    use RefreshDatabase;

    public function test_visible_to_scope_rules(): void
    {
        $inboxA = Inbox::factory()->create();
        $inboxB = Inbox::factory()->create();

        $open = KbArticle::factory()->create();
        $scopedA = KbArticle::factory()->create();
        KbArticleGroup::where('translation_group', $scopedA->translation_group)->update(['inbox_id' => $inboxA->id]);
        $draft = KbArticle::factory()->draft()->create();
        $draftScoped = KbArticle::factory()->create(['status' => KbArticleStatus::InReview]);
        KbArticleGroup::where('translation_group', $draftScoped->translation_group)->update(['inbox_id' => $inboxA->id]);

        $ids = fn (?Inbox $inbox) => KbArticle::visibleTo($inbox)->pluck('id')->sort()->values()->all();

        $this->assertSame([$open->id, $scopedA->id], $ids($inboxA));
        $this->assertSame([$open->id], $ids($inboxB));
        $this->assertSame([$open->id], $ids(null));
        $this->assertNotContains($draft->id, $ids($inboxA));
        $this->assertNotContains($draftScoped->id, $ids($inboxA));
    }
}
