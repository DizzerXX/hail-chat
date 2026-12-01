<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class KbArticleGroup extends Model
{
    /** @use HasFactory<\Database\Factories\KbArticleGroupFactory> */
    use HasFactory;

    protected $fillable = [
        'translation_group',
        'category_id',
        'slug',
        'inbox_id',
        'audience',
        'reviewer_notes',
    ];

    protected $casts = [
        'pending_translations' => 'array',
    ];

    /**
     * Atomically set one language's pending entry. A jsonb_set update, so two
     * languages queued at once never overwrite each other's keys.
     *
     * @param  array<string, string>  $entry
     */
    public static function setPending(string $translationGroup, string $language, array $entry): void
    {
        DB::update(
            'update kb_article_groups set pending_translations = jsonb_set(pending_translations, ARRAY[?]::text[], ?::jsonb, true) where translation_group = ?',
            [$language, json_encode($entry), $translationGroup],
        );
    }

    public static function clearPending(string $translationGroup, string $language): void
    {
        DB::update(
            'update kb_article_groups set pending_translations = pending_translations - ? where translation_group = ?',
            [$language, $translationGroup],
        );
    }

    /** Remove the entry only while it is still queued, so a recorded failure survives. */
    public static function clearQueued(string $translationGroup, string $language): void
    {
        DB::update(
            "update kb_article_groups set pending_translations = pending_translations - ? where translation_group = ? and pending_translations -> ? ->> 'status' = 'queued'",
            [$language, $translationGroup, $language],
        );
    }

    /** Seconds after which a queued entry counts as stale and may be re-queued. */
    public const QUEUED_STALE_AFTER = 300;

    /** Mark a language queued unless a fresh queued entry exists. False means it is already queued. */
    public static function markQueued(string $translationGroup, string $language): bool
    {
        return DB::update(
            "update kb_article_groups set pending_translations = jsonb_set(pending_translations, ARRAY[?]::text[], jsonb_build_object('status', 'queued', 'queued_at', extract(epoch from now())::bigint), true) where translation_group = ? and (coalesce(pending_translations -> ? ->> 'status', '') <> 'queued' or coalesce((pending_translations -> ? ->> 'queued_at')::bigint, 0) < extract(epoch from now()) - ".self::QUEUED_STALE_AFTER.')',
            [$language, $translationGroup, $language, $language],
        ) === 1;
    }

    public function articles(): HasMany
    {
        return $this->hasMany(KbArticle::class, 'translation_group', 'translation_group');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(KbDocument::class)->orderByDesc('version');
    }

    /** The highest-numbered version. */
    public function currentDocument(): HasOne
    {
        return $this->hasOne(KbDocument::class)->ofMany('version', 'max');
    }

    public function category(): BelongsTo
    {
        return $this->belongsTo(KbCategory::class, 'category_id');
    }

    public function inbox(): BelongsTo
    {
        return $this->belongsTo(Inbox::class);
    }

    /** Groups open to every inbox, or scoped to this one. */
    public function scopeForInbox(Builder $query, Inbox $inbox): Builder
    {
        return $query->where(function (Builder $q) use ($inbox) {
            $q->whereNull('inbox_id')->orWhere('inbox_id', $inbox->getKey());
        });
    }

    /** A slug from the question, suffixed -2, -3... until no other group has it. */
    public static function uniqueSlug(string $question, ?int $ignoreId = null): string
    {
        // Slug first: transliteration can expand ('@' becomes 'at'). Cap the base
        // below the column width so a -N suffix still fits in varchar(120).
        $base = rtrim(Str::limit(Str::slug($question), 110, ''), '-') ?: 'article';
        $slug = $base;
        $n = 1;

        while (static::query()
            ->where('slug', $slug)
            ->when($ignoreId !== null, fn (Builder $q) => $q->whereKeyNot($ignoreId))
            ->exists()) {
            $slug = $base.'-'.(++$n);
        }

        return $slug;
    }

    /**
     * Create a group row for every kb_articles.translation_group lacking one.
     * Query builder only, so the migration does not depend on model events.
     *
     * @return int groups created
     */
    public static function backfillFromArticles(): int
    {
        $existing = DB::table('kb_article_groups')->pluck('translation_group')->all();
        $created = 0;

        $uuids = DB::table('kb_articles')->distinct()->pluck('translation_group')->diff($existing);

        foreach ($uuids as $uuid) {
            $rows = DB::table('kb_articles')->where('translation_group', $uuid)->get();
            $source = $rows->firstWhere('language', 'en') ?? $rows->firstWhere('language', 'ms') ?? $rows->first();

            DB::table('kb_article_groups')->insert([
                'translation_group' => $uuid,
                'slug' => static::uniqueSlug($source->question),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $created++;
        }

        return $created;
    }
}
