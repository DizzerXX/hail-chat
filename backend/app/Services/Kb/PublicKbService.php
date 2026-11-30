<?php

namespace App\Services\Kb;

use App\Models\KbArticle;
use App\Models\Inbox;
use Illuminate\Database\Eloquent\Collection;

class PublicKbService
{
    /**
     * Approved articles visible to the inbox, in the given language; unknown or
     * missing languages fall back to the configured default. A group whose
     * row in that language is not approved is simply absent. Ordered by
     * category position then id (uncategorised last), then question
     * case-insensitively.
     *
     * @return Collection<int, KbArticle>
     */
    public function list(Inbox $inbox, ?string $language, bool $includeAgentsOnly): Collection
    {
        return KbArticle::query()
            ->visibleTo($inbox, $includeAgentsOnly)
            ->language($this->normalizeLanguage($language))
            ->with('group.category', 'group.currentDocument')
            ->get()
            ->sortBy([
                fn (KbArticle $a, KbArticle $b) => ($a->group?->category?->position ?? PHP_INT_MAX) <=> ($b->group?->category?->position ?? PHP_INT_MAX),
                fn (KbArticle $a, KbArticle $b) => ($a->group?->category?->id ?? PHP_INT_MAX) <=> ($b->group?->category?->id ?? PHP_INT_MAX),
                fn (KbArticle $a, KbArticle $b) => strcasecmp($a->question, $b->question),
            ])
            ->values();
    }

    private function normalizeLanguage(?string $language): string
    {
        if ($language !== null && in_array($language, config('tdechat.languages'), true)) {
            return $language;
        }

        return config('tdechat.default_language');
    }
}
