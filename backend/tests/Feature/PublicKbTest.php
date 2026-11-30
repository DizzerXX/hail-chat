<?php

namespace Tests\Feature;

use App\Enums\KbArticleStatus;
use App\Models\KbArticle;
use App\Models\KbCategory;
use App\Models\KbArticleGroup;
use App\Models\Inbox;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class PublicKbTest extends TestCase
{
    use RefreshDatabase;

    private Inbox $inbox;

    protected function setUp(): void
    {
        parent::setUp();

        $this->inbox = Inbox::factory()->create();
        KbArticle::factory()->count(2)->create();
        KbArticle::factory()->english()->create(['question' => 'How do I reset my password?']);
        KbArticle::factory()->draft()->create();
    }

    public function test_lists_default_language_when_none_given(): void
    {
        $this->getJson("/api/v1/public/inboxes/{$this->inbox->slug}/kb-articles")
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.language', 'ms');
    }

    public function test_language_filter_actually_filters(): void
    {
        $response = $this->getJson("/api/v1/public/inboxes/{$this->inbox->slug}/kb-articles?language=en");

        $response->assertOk()->assertJsonCount(1, 'data');

        $this->assertSame(
            ['en'],
            collect($response->json('data'))->pluck('language')->unique()->values()->all(),
        );
    }

    public function test_unknown_language_falls_back_to_default(): void
    {
        $this->getJson("/api/v1/public/inboxes/{$this->inbox->slug}/kb-articles?language=de")
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.language', 'ms');
    }

    public function test_only_approved_rows_are_listed(): void
    {
        $approved = KbArticle::factory()->create(['question' => 'Approved one?']);
        $hidden = [
            KbArticle::factory()->draft()->create(),
            KbArticle::factory()->create(['status' => KbArticleStatus::InReview]),
            KbArticle::factory()->create(['status' => KbArticleStatus::NeedsUpdate]),
        ];

        $ids = collect($this->getJson($this->url())->assertOk()->json('data'))->pluck('id');

        $this->assertTrue($ids->contains($approved->id));
        foreach ($hidden as $article) {
            $this->assertFalse($ids->contains($article->id));
        }
    }

    public function test_mixed_status_group_hides_unapproved_language(): void
    {
        $en = KbArticle::factory()->english()->create(['question' => 'English visible?']);
        KbArticle::factory()->inGroup($en->translation_group)->create([
            'status' => KbArticleStatus::InReview,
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
        $scoped = KbArticle::factory()->create(['question' => 'Scoped to other?']);
        KbArticleGroup::where('translation_group', $scoped->translation_group)->update(['inbox_id' => $other->id]);

        $mine = collect($this->getJson($this->url())->json('data'))->pluck('id');
        $theirs = collect($this->getJson("/api/v1/public/inboxes/{$other->slug}/kb-articles")->json('data'))->pluck('id');

        $this->assertFalse($mine->contains($scoped->id));
        $this->assertTrue($theirs->contains($scoped->id));
    }

    public function test_category_name_follows_row_language(): void
    {
        $category = KbCategory::factory()->create(['names' => ['ms' => 'Akaun', 'en' => 'Account']]);
        $en = KbArticle::factory()->english()->create();
        $ms = KbArticle::factory()->inGroup($en->translation_group)->create();
        KbArticleGroup::where('translation_group', $en->translation_group)->update(['category_id' => $category->id]);

        $msRow = collect($this->getJson($this->url('?language=ms'))->json('data'))->firstWhere('id', $ms->id);
        $enRow = collect($this->getJson($this->url('?language=en'))->json('data'))->firstWhere('id', $en->id);

        $this->assertSame(['id' => $category->id, 'name' => 'Akaun'], $msRow['category']);
        $this->assertSame(['id' => $category->id, 'name' => 'Account'], $enRow['category']);
        $this->assertNotEmpty($enRow['slug']);
    }

    public function test_uncategorised_has_null_category_and_sorts_last(): void
    {
        $second = KbCategory::factory()->create(['position' => 2]);
        $first = KbCategory::factory()->create(['position' => 1]);
        $none = KbArticle::factory()->create(['question' => 'AAA uncategorised?']);
        $inSecond = KbArticle::factory()->create(['question' => 'BBB second?']);
        $inFirst = KbArticle::factory()->create(['question' => 'CCC first?']);
        KbArticleGroup::where('translation_group', $inSecond->translation_group)->update(['category_id' => $second->id]);
        KbArticleGroup::where('translation_group', $inFirst->translation_group)->update(['category_id' => $first->id]);

        $data = collect($this->getJson($this->url())->json('data'));
        $order = $data->pluck('id')->values();

        $this->assertSame($inFirst->id, $order[0]);
        $this->assertSame($inSecond->id, $order[1]);
        $this->assertNull($data->firstWhere('id', $none->id)['category']);
        $this->assertGreaterThan(1, $order->search($none->id));
    }

    public function test_draft_kb_article_is_hidden_while_approved_is_listed(): void
    {
        $approved = KbArticle::factory()->create();
        $draft = KbArticle::factory()->draft()->create();

        $ids = collect($this->getJson($this->url())->json('data'))->pluck('id');

        $this->assertTrue($ids->contains($approved->id));
        $this->assertFalse($ids->contains($draft->id));
    }

    private function url(string $query = ''): string
    {
        return "/api/v1/public/inboxes/{$this->inbox->slug}/kb-articles{$query}";
    }

    public function test_equal_position_categories_stay_grouped_and_questions_sort_case_insensitively(): void
    {
        KbArticle::query()->delete();

        $a = KbCategory::factory()->create(['position' => 1]);
        $b = KbCategory::factory()->create(['position' => 1]);
        $rows = [
            ['Dog', $a], ['Cat', $b], ['Bee', $a], ['Ant', $b],
        ];
        foreach ($rows as [$q, $cat]) {
            $article = KbArticle::factory()->create(['question' => $q]);
            KbArticleGroup::where('translation_group', $article->translation_group)->update(['category_id' => $cat->id]);
        }
        $apple = KbArticle::factory()->create(['question' => 'apple']);
        $banana = KbArticle::factory()->create(['question' => 'Banana']);

        $questions = array_column($this->getJson($this->url())->assertOk()->json('data'), 'question');

        $this->assertSame(['Bee', 'Dog', 'Ant', 'Cat', 'apple', 'Banana'], $questions);
    }
}
