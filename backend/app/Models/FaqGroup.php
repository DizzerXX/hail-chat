<?php

namespace App\Models;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Not an Eloquent model. It exists only because migration
 * 2026_11_26_100200_replace_faq_is_active_with_status calls
 * FaqGroup::backfillFromFaqs(), and old migrations are never edited.
 * That migration runs while the tables still carry their OLD names
 * (faqs, faq_groups), so this class uses those names on purpose.
 * Do not use it anywhere else; use KbArticleGroup.
 */
final class FaqGroup
{
    /** A slug from the question, suffixed -2, -3... until no other group has it. */
    private static function uniqueSlug(string $question): string
    {
        $base = rtrim(Str::limit(Str::slug($question), 110, ''), '-') ?: 'faq';
        $slug = $base;
        $n = 1;

        while (DB::table('faq_groups')->where('slug', $slug)->exists()) {
            $slug = $base.'-'.(++$n);
        }

        return $slug;
    }

    /**
     * Create a group row for every faqs.translation_group lacking one.
     *
     * @return int groups created
     */
    public static function backfillFromFaqs(): int
    {
        $existing = DB::table('faq_groups')->pluck('translation_group')->all();
        $created = 0;

        $uuids = DB::table('faqs')->distinct()->pluck('translation_group')->diff($existing);

        foreach ($uuids as $uuid) {
            $rows = DB::table('faqs')->where('translation_group', $uuid)->get();
            $source = $rows->firstWhere('language', 'en') ?? $rows->firstWhere('language', 'ms') ?? $rows->first();

            DB::table('faq_groups')->insert([
                'translation_group' => $uuid,
                'slug' => self::uniqueSlug($source->question),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $created++;
        }

        return $created;
    }
}
