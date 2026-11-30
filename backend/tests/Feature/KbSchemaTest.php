<?php

namespace Tests\Feature;

use App\Enums\KbArticleStatus;
use App\Models\KbArticle;
use App\Models\KbCategory;
use App\Models\KbArticleGroup;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class KbSchemaTest extends TestCase
{
    use RefreshDatabase;

    /** Articles predating kb_article_groups have no group row; recreate that state. */
    private function detachGroups(): void
    {
        // The table rename keeps the constraint's original name.
        Schema::table('kb_articles', fn ($table) => $table->dropForeign('faqs_translation_group_foreign'));
        DB::table('kb_article_groups')->delete();
    }

    public function test_backfill_creates_one_group_per_translation_group_slugged_from_english(): void
    {
        $uuid = (string) Str::uuid();
        KbArticle::factory()->create(['translation_group' => $uuid, 'question' => 'Bagaimana set semula kata laluan?']);
        KbArticle::factory()->english()->create(['translation_group' => $uuid, 'question' => 'How do I reset my password?']);
        $this->detachGroups();

        $this->assertSame(1, KbArticleGroup::backfillFromArticles());
        $this->assertSame(1, KbArticleGroup::count());
        $this->assertSame('how-do-i-reset-my-password', KbArticleGroup::first()->slug);
        $this->assertSame(0, KbArticleGroup::backfillFromArticles());
    }

    public function test_backfill_falls_back_to_malay_question(): void
    {
        KbArticle::factory()->create(['question' => 'Apa itu TDEChat?']);
        $this->detachGroups();

        KbArticleGroup::backfillFromArticles();

        $this->assertSame('apa-itu-tdechat', KbArticleGroup::first()->slug);
    }

    public function test_slug_is_unique_with_numeric_suffix(): void
    {
        $a = KbArticle::factory()->english()->create(['question' => 'How do I reset my password?']);
        $b = KbArticle::factory()->english()->create(['question' => 'How do I reset my password?']);

        $this->assertSame('how-do-i-reset-my-password', $a->group->slug);
        $this->assertSame('how-do-i-reset-my-password-2', $b->group->slug);
    }

    public function test_deleting_group_cascades_articles(): void
    {
        $article = KbArticle::factory()->create();
        KbArticle::factory()->english()->create(['translation_group' => $article->translation_group]);

        $article->group->delete();

        $this->assertSame(0, KbArticle::count());
    }

    public function test_status_defaults_and_approved_scope(): void
    {
        KbArticle::factory()->create();
        KbArticle::factory()->draft()->create();

        $this->assertSame(1, KbArticle::approved()->count());
        $this->assertSame(KbArticleStatus::Draft, KbArticle::where('status', 'draft')->first()->status);
        $this->assertFalse(Schema::hasColumn('kb_articles', 'is_active'));
    }

    public function test_category_name_falls_back_to_first_non_empty(): void
    {
        $category = KbCategory::factory()->create(['names' => ['ms' => '', 'en' => 'Billing']]);

        $this->assertSame('Billing', $category->name('ms'));
        $this->assertSame('Billing', $category->name('en'));
        $this->assertSame(1, DB::table('kb_categories')->count());
    }

    public function test_slug_stays_within_column_when_transliteration_expands(): void
    {
        $question = str_repeat('@', 100);

        $first = KbArticle::factory()->create(['question' => $question]);
        $second = KbArticle::factory()->create(['question' => $question]);

        $slugs = [$first->group->slug, $second->group->slug];

        foreach ($slugs as $slug) {
            $this->assertLessThanOrEqual(120, strlen($slug));
            $this->assertDoesNotMatchRegularExpression('/-$/', $slug);
        }
        $this->assertCount(2, array_unique($slugs));
    }

    public function test_existing_group_does_not_compute_a_slug(): void
    {
        $en = KbArticle::factory()->english()->create();
        $before = KbArticleGroup::count();

        KbArticle::factory()->inGroup($en->translation_group)->create();

        $this->assertSame($before, KbArticleGroup::count());
        $this->assertSame(1, KbArticleGroup::where('translation_group', $en->translation_group)->count());
    }
}
