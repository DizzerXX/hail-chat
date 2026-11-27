<?php

namespace Tests\Feature;

use App\Enums\FaqStatus;
use App\Models\Faq;
use App\Models\FaqCategory;
use App\Models\FaqGroup;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class FaqSchemaTest extends TestCase
{
    use RefreshDatabase;

    /** Faqs predating faq_groups have no group row; recreate that state. */
    private function detachGroups(): void
    {
        Schema::table('faqs', fn ($table) => $table->dropForeign(['translation_group']));
        DB::table('faq_groups')->delete();
    }

    public function test_backfill_creates_one_group_per_translation_group_slugged_from_english(): void
    {
        $uuid = (string) Str::uuid();
        Faq::factory()->create(['translation_group' => $uuid, 'question' => 'Bagaimana set semula kata laluan?']);
        Faq::factory()->english()->create(['translation_group' => $uuid, 'question' => 'How do I reset my password?']);
        $this->detachGroups();

        $this->assertSame(1, FaqGroup::backfillFromFaqs());
        $this->assertSame(1, FaqGroup::count());
        $this->assertSame('how-do-i-reset-my-password', FaqGroup::first()->slug);
        $this->assertSame(0, FaqGroup::backfillFromFaqs());
    }

    public function test_backfill_falls_back_to_malay_question(): void
    {
        Faq::factory()->create(['question' => 'Apa itu TDEChat?']);
        $this->detachGroups();

        FaqGroup::backfillFromFaqs();

        $this->assertSame('apa-itu-tdechat', FaqGroup::first()->slug);
    }

    public function test_slug_is_unique_with_numeric_suffix(): void
    {
        $a = Faq::factory()->english()->create(['question' => 'How do I reset my password?']);
        $b = Faq::factory()->english()->create(['question' => 'How do I reset my password?']);

        $this->assertSame('how-do-i-reset-my-password', $a->group->slug);
        $this->assertSame('how-do-i-reset-my-password-2', $b->group->slug);
    }

    public function test_deleting_group_cascades_faqs(): void
    {
        $faq = Faq::factory()->create();
        Faq::factory()->english()->create(['translation_group' => $faq->translation_group]);

        $faq->group->delete();

        $this->assertSame(0, Faq::count());
    }

    public function test_status_defaults_and_approved_scope(): void
    {
        Faq::factory()->create();
        Faq::factory()->draft()->create();

        $this->assertSame(1, Faq::approved()->count());
        $this->assertSame(FaqStatus::Draft, Faq::where('status', 'draft')->first()->status);
        $this->assertFalse(Schema::hasColumn('faqs', 'is_active'));
    }

    public function test_category_name_falls_back_to_first_non_empty(): void
    {
        $category = FaqCategory::factory()->create(['names' => ['ms' => '', 'en' => 'Billing']]);

        $this->assertSame('Billing', $category->name('ms'));
        $this->assertSame('Billing', $category->name('en'));
        $this->assertSame(1, DB::table('faq_categories')->count());
    }

    public function test_slug_stays_within_column_when_transliteration_expands(): void
    {
        $question = str_repeat('@', 100);

        $first = Faq::factory()->create(['question' => $question]);
        $second = Faq::factory()->create(['question' => $question]);

        $slugs = [$first->group->slug, $second->group->slug];

        foreach ($slugs as $slug) {
            $this->assertLessThanOrEqual(120, strlen($slug));
            $this->assertDoesNotMatchRegularExpression('/-$/', $slug);
        }
        $this->assertCount(2, array_unique($slugs));
    }

    public function test_existing_group_does_not_compute_a_slug(): void
    {
        $en = Faq::factory()->english()->create();
        $before = FaqGroup::count();

        Faq::factory()->inGroup($en->translation_group)->create();

        $this->assertSame($before, FaqGroup::count());
        $this->assertSame(1, FaqGroup::where('translation_group', $en->translation_group)->count());
    }
}
