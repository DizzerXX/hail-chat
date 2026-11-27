<?php

namespace Tests\Feature;

use App\Enums\FaqStatus;
use App\Models\Faq;
use App\Models\FaqCategory;
use App\Models\FaqGroup;
use App\Models\Inbox;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PublicFaqTest extends TestCase
{
    use RefreshDatabase;

    private Inbox $inbox;

    protected function setUp(): void
    {
        parent::setUp();

        $this->inbox = Inbox::factory()->create();
        Faq::factory()->count(2)->create();
        Faq::factory()->english()->create(['question' => 'How do I reset my password?']);
        Faq::factory()->draft()->create();
    }

    public function test_lists_default_language_when_none_given(): void
    {
        $this->getJson("/api/v1/public/inboxes/{$this->inbox->slug}/faqs")
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.language', 'ms');
    }

    public function test_language_filter_actually_filters(): void
    {
        $response = $this->getJson("/api/v1/public/inboxes/{$this->inbox->slug}/faqs?language=en");

        $response->assertOk()->assertJsonCount(1, 'data');

        $this->assertSame(
            ['en'],
            collect($response->json('data'))->pluck('language')->unique()->values()->all(),
        );
    }

    public function test_unknown_language_falls_back_to_default(): void
    {
        $this->getJson("/api/v1/public/inboxes/{$this->inbox->slug}/faqs?language=de")
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.language', 'ms');
    }

    public function test_only_approved_rows_are_listed(): void
    {
        $approved = Faq::factory()->create(['question' => 'Approved one?']);
        $hidden = [
            Faq::factory()->draft()->create(),
            Faq::factory()->create(['status' => FaqStatus::InReview]),
            Faq::factory()->create(['status' => FaqStatus::NeedsUpdate]),
        ];

        $ids = collect($this->getJson($this->url())->assertOk()->json('data'))->pluck('id');

        $this->assertTrue($ids->contains($approved->id));
        foreach ($hidden as $faq) {
            $this->assertFalse($ids->contains($faq->id));
        }
    }

    public function test_mixed_status_group_hides_unapproved_language(): void
    {
        $en = Faq::factory()->english()->create(['question' => 'English visible?']);
        Faq::factory()->inGroup($en->translation_group)->create([
            'status' => FaqStatus::InReview,
            'question' => 'Soalan Melayu tersembunyi?',
        ]);

        $ms = $this->getJson($this->url('?language=ms'))->assertOk()->json('data');
        $this->assertNotContains('Soalan Melayu tersembunyi?', array_column($ms, 'question'));

        $enList = $this->getJson($this->url('?language=en'))->json('data');
        $this->assertContains('English visible?', array_column($enList, 'question'));
    }

    public function test_inbox_scoped_group_only_on_its_inbox(): void
    {
        $other = Inbox::factory()->create();
        $scoped = Faq::factory()->create(['question' => 'Scoped to other?']);
        FaqGroup::where('translation_group', $scoped->translation_group)->update(['inbox_id' => $other->id]);

        $mine = collect($this->getJson($this->url())->json('data'))->pluck('id');
        $theirs = collect($this->getJson("/api/v1/public/inboxes/{$other->slug}/faqs")->json('data'))->pluck('id');

        $this->assertFalse($mine->contains($scoped->id));
        $this->assertTrue($theirs->contains($scoped->id));
    }

    public function test_category_name_follows_row_language(): void
    {
        $category = FaqCategory::factory()->create(['names' => ['ms' => 'Akaun', 'en' => 'Account']]);
        $en = Faq::factory()->english()->create();
        $ms = Faq::factory()->inGroup($en->translation_group)->create();
        FaqGroup::where('translation_group', $en->translation_group)->update(['category_id' => $category->id]);

        $msRow = collect($this->getJson($this->url('?language=ms'))->json('data'))->firstWhere('id', $ms->id);
        $enRow = collect($this->getJson($this->url('?language=en'))->json('data'))->firstWhere('id', $en->id);

        $this->assertSame(['id' => $category->id, 'name' => 'Akaun'], $msRow['category']);
        $this->assertSame(['id' => $category->id, 'name' => 'Account'], $enRow['category']);
        $this->assertNotEmpty($enRow['slug']);
    }

    public function test_uncategorised_has_null_category_and_sorts_last(): void
    {
        $second = FaqCategory::factory()->create(['position' => 2]);
        $first = FaqCategory::factory()->create(['position' => 1]);
        $none = Faq::factory()->create(['question' => 'AAA uncategorised?']);
        $inSecond = Faq::factory()->create(['question' => 'BBB second?']);
        $inFirst = Faq::factory()->create(['question' => 'CCC first?']);
        FaqGroup::where('translation_group', $inSecond->translation_group)->update(['category_id' => $second->id]);
        FaqGroup::where('translation_group', $inFirst->translation_group)->update(['category_id' => $first->id]);

        $data = collect($this->getJson($this->url())->json('data'));
        $order = $data->pluck('id')->values();

        $this->assertSame($inFirst->id, $order[0]);
        $this->assertSame($inSecond->id, $order[1]);
        $this->assertNull($data->firstWhere('id', $none->id)['category']);
        $this->assertGreaterThan(1, $order->search($none->id));
    }

    public function test_draft_faq_is_hidden_while_approved_is_listed(): void
    {
        $approved = Faq::factory()->create();
        $draft = Faq::factory()->draft()->create();

        $ids = collect($this->getJson($this->url())->json('data'))->pluck('id');

        $this->assertTrue($ids->contains($approved->id));
        $this->assertFalse($ids->contains($draft->id));
    }

    private function url(string $query = ''): string
    {
        return "/api/v1/public/inboxes/{$this->inbox->slug}/faqs{$query}";
    }

    public function test_equal_position_categories_stay_grouped_and_questions_sort_case_insensitively(): void
    {
        Faq::query()->delete();

        $a = FaqCategory::factory()->create(['position' => 1]);
        $b = FaqCategory::factory()->create(['position' => 1]);
        $rows = [
            ['Dog', $a], ['Cat', $b], ['Bee', $a], ['Ant', $b],
        ];
        foreach ($rows as [$q, $cat]) {
            $faq = Faq::factory()->create(['question' => $q]);
            FaqGroup::where('translation_group', $faq->translation_group)->update(['category_id' => $cat->id]);
        }
        $apple = Faq::factory()->create(['question' => 'apple']);
        $banana = Faq::factory()->create(['question' => 'Banana']);

        $questions = array_column($this->getJson($this->url())->assertOk()->json('data'), 'question');

        $this->assertSame(['Bee', 'Dog', 'Ant', 'Cat', 'apple', 'Banana'], $questions);
    }
}
