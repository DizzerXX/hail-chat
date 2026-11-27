<?php

namespace App\Models;

use App\Enums\FaqStatus;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Str;

class Faq extends Model
{
    /** @use HasFactory<\Database\Factories\FaqFactory> */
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
        static::creating(function (Faq $faq) {
            $faq->translation_group ??= (string) Str::uuid();

            // The values closure only runs when the group row is missing.
            FaqGroup::firstOrCreate(
                ['translation_group' => $faq->translation_group],
                fn () => ['slug' => FaqGroup::uniqueSlug($faq->question)],
            );
        });
    }

    protected function casts(): array
    {
        return [
            'keywords' => 'array',
            'status' => FaqStatus::class,
            'usage_count' => 'integer',
        ];
    }

    public function scopeLanguage(Builder $query, string $language): Builder
    {
        return $query->where('language', $language);
    }

    public function scopeApproved(Builder $query): Builder
    {
        return $query->where('status', FaqStatus::Approved->value);
    }

    /** Approved FAQs visible to the inbox; with no inbox, only unscoped groups. */
    public function scopeVisibleTo(Builder $query, ?Inbox $inbox): Builder
    {
        return $query->approved()->whereHas(
            'group',
            fn ($q) => $inbox ? $q->forInbox($inbox) : $q->whereNull('inbox_id'),
        );
    }

    public function group(): BelongsTo
    {
        return $this->belongsTo(FaqGroup::class, 'translation_group', 'translation_group');
    }

    /**
     * Sibling rows carrying this FAQ in other languages.
     */
    public function translations(): Builder
    {
        return static::query()
            ->where('translation_group', $this->translation_group)
            ->whereKeyNot($this->getKey());
    }

    public function faqQueries(): HasMany
    {
        return $this->hasMany(FaqQuery::class, 'matched_faq_id');
    }
}
