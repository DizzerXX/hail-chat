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

class FaqGroup extends Model
{
    /** @use HasFactory<\Database\Factories\FaqGroupFactory> */
    use HasFactory;

    protected $fillable = [
        'translation_group',
        'category_id',
        'slug',
        'inbox_id',
        'reviewer_notes',
    ];

    public function faqs(): HasMany
    {
        return $this->hasMany(Faq::class, 'translation_group', 'translation_group');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(FaqDocument::class)->orderByDesc('version');
    }

    /** The highest-numbered version. */
    public function currentDocument(): HasOne
    {
        return $this->hasOne(FaqDocument::class)->ofMany('version', 'max');
    }

    public function category(): BelongsTo
    {
        return $this->belongsTo(FaqCategory::class, 'category_id');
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
        $base = rtrim(Str::limit(Str::slug($question), 110, ''), '-') ?: 'faq';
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
     * Create a group row for every faqs.translation_group lacking one.
     * Query builder only, so the migration does not depend on model events.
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
                'slug' => static::uniqueSlug($source->question),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $created++;
        }

        return $created;
    }
}
