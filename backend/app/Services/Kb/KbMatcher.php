<?php

namespace App\Services\Kb;

use App\Enums\WebhookEvent;
use App\Models\Conversation;
use App\Models\KbArticle;
use App\Models\KbQuery;
use App\Models\Inbox;
use App\Services\Webhooks\WebhookDispatcher;
use Illuminate\Support\Collection;

class KbMatcher
{
    public function __construct(private WebhookDispatcher $webhooks)
    {
    }

    /**
     * Keyword-match a visitor query against the KB article base in the visitor's
     * language, falling back to the configured fallback language. Only approved
     * articles in groups open to the conversation's inbox (or to all inboxes, when
     * there is no inbox) are eligible, in every language tried. Every
     * lookup is logged to kb_queries; misses fire the kb.missed webhook.
     */
    public function match(string $query, string $language, ?Conversation $conversation = null): ?KbArticle
    {
        $best = $this->rankedWithFallback($query, $language, $conversation?->inbox, false)->first();

        KbQuery::create([
            'conversation_id' => $conversation?->id,
            'query_text' => $query,
            'language' => $language,
            'matched_kb_article_id' => $best?->id,
        ]);

        if ($best !== null) {
            $best->increment('usage_count');

            return $best;
        }

        $this->webhooks->dispatch(WebhookEvent::KbMissed, [
            'query' => $query,
            'language' => $language,
            'conversation' => $conversation?->uuid,
            'inbox' => $conversation?->inbox?->slug,
        ], $conversation?->inbox);

        return null;
    }

    /**
     * Read-only variant of match() for agent-facing suggestions: the same
     * ranking and fallback language, but nothing is logged, counted or fired.
     *
     * @return Collection<int, KbArticle>
     */
    public function suggest(string $query, string $language, ?Inbox $inbox, int $limit = 3, bool $includeAgentsOnly = false): Collection
    {
        return $this->rankedWithFallback($query, $language, $inbox, $includeAgentsOnly)
            ->take($limit)
            ->each(fn (KbArticle $article) => $article->loadMissing('group.category', 'group.currentDocument'))
            ->values();
    }

    /**
     * Ranked matches in the first language that yields any.
     *
     * @return Collection<int, KbArticle>
     */
    private function rankedWithFallback(string $query, string $language, ?Inbox $inbox, bool $includeAgentsOnly): Collection
    {
        foreach (array_unique([$language, config('tdechat.fallback_language')]) as $candidateLanguage) {
            $ranked = $this->ranked($query, $candidateLanguage, $inbox, $includeAgentsOnly);

            if ($ranked->isNotEmpty()) {
                return $ranked;
            }
        }

        return collect();
    }

    /**
     * Visible articles in one language with at least one keyword hit, best first
     * (score, then usage).
     *
     * @return Collection<int, KbArticle>
     */
    private function ranked(string $query, string $language, ?Inbox $inbox, bool $includeAgentsOnly): Collection
    {
        $tokens = $this->tokenize($query);

        if ($tokens === []) {
            return collect();
        }

        return KbArticle::query()
            ->visibleTo($inbox, $includeAgentsOnly)
            ->language($language)
            ->get()
            ->map(fn (KbArticle $article) => ['article' => $article, 'score' => $this->score($article, $tokens)])
            ->filter(fn (array $candidate) => $candidate['score'] > 0)
            ->sort(fn (array $a, array $b) => [$b['score'], $b['article']->usage_count] <=> [$a['score'], $a['article']->usage_count])
            ->map(fn (array $candidate) => $candidate['article'])
            ->values();
    }

    /**
     * Score = number of KB article keywords fully present in the query. Multi-word
     * keywords require every word to appear.
     *
     * @param  list<string>  $tokens
     */
    private function score(KbArticle $article, array $tokens): int
    {
        $score = 0;

        foreach ($article->keywords ?? [] as $keyword) {
            $keywordTokens = $this->tokenize($keyword);

            if ($keywordTokens !== [] && array_intersect($keywordTokens, $tokens) === $keywordTokens) {
                $score++;
            }
        }

        return $score;
    }

    /**
     * @return list<string>
     */
    private function tokenize(string $text): array
    {
        return preg_split('/[^\p{L}\p{N}]+/u', mb_strtolower($text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    }
}
