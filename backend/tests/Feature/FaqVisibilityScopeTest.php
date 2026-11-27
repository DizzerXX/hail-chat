<?php

namespace Tests\Feature;

use App\Enums\FaqStatus;
use App\Models\Faq;
use App\Models\FaqGroup;
use App\Models\Inbox;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class FaqVisibilityScopeTest extends TestCase
{
    use RefreshDatabase;

    public function test_visible_to_scope_rules(): void
    {
        $inboxA = Inbox::factory()->create();
        $inboxB = Inbox::factory()->create();

        $open = Faq::factory()->create();
        $scopedA = Faq::factory()->create();
        FaqGroup::where('translation_group', $scopedA->translation_group)->update(['inbox_id' => $inboxA->id]);
        $draft = Faq::factory()->draft()->create();
        $draftScoped = Faq::factory()->create(['status' => FaqStatus::InReview]);
        FaqGroup::where('translation_group', $draftScoped->translation_group)->update(['inbox_id' => $inboxA->id]);

        $ids = fn (?Inbox $inbox) => Faq::visibleTo($inbox)->pluck('id')->sort()->values()->all();

        $this->assertSame([$open->id, $scopedA->id], $ids($inboxA));
        $this->assertSame([$open->id], $ids($inboxB));
        $this->assertSame([$open->id], $ids(null));
        $this->assertNotContains($draft->id, $ids($inboxA));
        $this->assertNotContains($draftScoped->id, $ids($inboxA));
    }
}
