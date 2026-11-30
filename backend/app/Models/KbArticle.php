<?php

namespace App\Models;

use App\Enums\KbArticleStatus;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class KbArticle extends Model
{
    /** @use HasFactory<\Database\Factories\KbArticleFactory> */
    use HasFactory;

    protected $fillable = [
        'translation_group',
        'language',
        'question',
        'answer',
        'keywords',
        'status',
        'usage_count',
    ];

    protected static function booted(): void
    {
        static::creating(function (KbArticle $article) {
            $article->translation_group ??= (string) Str::uuid();

            // The values closure only runs when the group row is missing.
            KbArticleGroup::firstOrCreate(
                ['translation_group' => $article->translation_group],
                fn () => ['slug' => KbArticleGroup::uniqueSlug($article->question)],
            );
        });
    }

    protected function casts(): array
    {
        return [
            'keywords' => 'array',
            'status' => KbArticleStatus::class,
            'usage_count' => 'integer',
        ];
    }

    public function scopeLanguage(Builder $query, string $language): Builder
    {
        return $query->where('language', $language);
    }

    public function scopeApproved(Builder $query): Builder
    {
        return $query->where('status', KbArticleStatus::Approved->value);
    }

    /** Approved articles visible to the inbox; with no inbox, only unscoped groups. */
    public function scopeVisibleTo(Builder $query, ?Inbox $inbox): Builder
    {
        return $query->approved()->whereHas(
            'group',
            fn ($q) => $inbox ? $q->forInbox($inbox) : $q->whereNull('inbox_id'),
        );
    }

    public function group(): BelongsTo
    {
        return $this->belongsTo(KbArticleGroup::class, 'translation_group', 'translation_group');
    }

    /**
     * Sibling rows carrying this KB article in other languages.
     */
    public function translations(): Builder
    {
        return static::query()
            ->where('translation_group', $this->translation_group)
            ->whereKeyNot($this->getKey());
    }

    public function kbQueries(): HasMany
    {
        return $this->hasMany(KbQuery::class, 'matched_kb_article_id');
    }
}
