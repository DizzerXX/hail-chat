<?php

namespace App\Services\Faq;

use App\Enums\WebhookEvent;
use App\Models\Conversation;
use App\Models\Faq;
use App\Models\FaqQuery;
use App\Models\Inbox;
use App\Services\Webhooks\WebhookDispatcher;
use Illuminate\Support\Collection;

class FaqMatcher
{
    public function __construct(private WebhookDispatcher $webhooks)
    {
    }

    /**
     * Keyword-match a visitor query against the FAQ base in the visitor's
     * language, falling back to the configured fallback language. Only approved
     * FAQs in groups open to the conversation's inbox (or to all inboxes, when
     * there is no inbox) are eligible, in every language tried. Every
     * lookup is logged to faq_queries; misses fire the faq.missed webhook.
     */
    public function match(string $query, string $language, ?Conversation $conversation = null): ?Faq
    {
        $best = $this->rankedWithFallback($query, $language, $conversation?->inbox)->first();

        FaqQuery::create([
            'conversation_id' => $conversation?->id,
            'query_text' => $query,
            'language' => $language,
            'matched_faq_id' => $best?->id,
        ]);

        if ($best !== null) {
            $best->increment('usage_count');

            return $best;
        }

        $this->webhooks->dispatch(WebhookEvent::FaqMissed, [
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
     * @return Collection<int, Faq>
     */
    public function suggest(string $query, string $language, ?Inbox $inbox, int $limit = 3): Collection
    {
        return $this->rankedWithFallback($query, $language, $inbox)
            ->take($limit)
            ->each(fn (Faq $faq) => $faq->loadMissing('group.category', 'group.currentDocument'))
            ->values();
    }

    /**
     * Ranked matches in the first language that yields any.
     *
     * @return Collection<int, Faq>
     */
    private function rankedWithFallback(string $query, string $language, ?Inbox $inbox): Collection
    {
        foreach (array_unique([$language, config('tdechat.fallback_language')]) as $candidateLanguage) {
            $ranked = $this->ranked($query, $candidateLanguage, $inbox);

            if ($ranked->isNotEmpty()) {
                return $ranked;
            }
        }

        return collect();
    }

    /**
     * Visible FAQs in one language with at least one keyword hit, best first
     * (score, then usage).
     *
     * @return Collection<int, Faq>
     */
    private function ranked(string $query, string $language, ?Inbox $inbox): Collection
    {
        $tokens = $this->tokenize($query);

        if ($tokens === []) {
            return collect();
        }

        return Faq::query()
            ->visibleTo($inbox)
            ->language($language)
            ->get()
            ->map(fn (Faq $faq) => ['faq' => $faq, 'score' => $this->score($faq, $tokens)])
            ->filter(fn (array $candidate) => $candidate['score'] > 0)
            ->sort(fn (array $a, array $b) => [$b['score'], $b['faq']->usage_count] <=> [$a['score'], $a['faq']->usage_count])
            ->map(fn (array $candidate) => $candidate['faq'])
            ->values();
    }

    /**
     * Score = number of FAQ keywords fully present in the query. Multi-word
     * keywords require every word to appear.
     *
     * @param  list<string>  $tokens
     */
    private function score(Faq $faq, array $tokens): int
    {
        $score = 0;

        foreach ($faq->keywords ?? [] as $keyword) {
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
