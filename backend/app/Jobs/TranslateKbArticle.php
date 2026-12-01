<?php

namespace App\Jobs;

use App\Contracts\TranslatorInterface;
use App\Enums\KbArticleStatus;
use App\Exceptions\KbTranslationRejected;
use App\Exceptions\TranslationException;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\DB;
use Illuminate\Queue\MaxAttemptsExceededException;
use Illuminate\Queue\TimeoutExceededException;
use Throwable;

/**
 * Machine-translate one KB article language version into another. The result
 * is always saved as In review; an approved target is never overwritten. The
 * outcome is recorded in kb_article_groups.pending_translations.
 */
class TranslateKbArticle implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;

    public int $tries = 1;

    public int $timeout = 120;

    public function __construct(
        public string $translationGroup,
        public string $source,
        public string $target,
    ) {
    }

    public function handle(TranslatorInterface $translator): void
    {
        try {
            $this->translateAndSave($translator);
        } catch (TranslationException|KbTranslationRejected $exception) {
            $this->recordFailure(['status' => 'failed', 'error' => $exception->getMessage()]);

            return;
        }

        KbArticleGroup::clearPending($this->translationGroup, $this->target);
    }

    public function failed(?Throwable $exception = null): void
    {
        // Never record the raw message: it may hold SQL or other internals.
        $timedOut = $exception instanceof TimeoutExceededException || $exception instanceof MaxAttemptsExceededException;

        $this->recordFailure(['status' => 'failed', 'error' => $timedOut ? 'Translation timed out.' : 'Translation failed.']);
    }

    /** @param  array<string, string>  $entry */
    private function recordFailure(array $entry): void
    {
        KbArticleGroup::setPending($this->translationGroup, $this->target, $entry);
    }

    private function translateAndSave(TranslatorInterface $translator): void
    {
        $source = KbArticle::where('translation_group', $this->translationGroup)->where('language', $this->source)->first();

        if ($source === null) {
            throw new KbTranslationRejected('The source version no longer exists.');
        }

        $existing = KbArticle::where('translation_group', $this->translationGroup)->where('language', $this->target)->first();

        if ($existing?->status === KbArticleStatus::Approved) {
            throw new KbTranslationRejected(self::APPROVED);
        }

        // Every translation call happens before any write.
        $translate = fn (string $text): string => $translator->translate($text, $this->source, $this->target);

        $question = $translate($source->question);
        $answer = $translate($source->answer);
        $keywords = collect($source->keywords ?? [])
            ->map(fn ($keyword) => trim((string) $keyword))
            ->filter()
            ->take(20)
            ->map($translate)
            ->map(fn (string $keyword) => trim($keyword))
            ->filter()
            ->unique(fn (string $keyword) => mb_strtolower($keyword))
            ->values()
            ->all();

        // Same limits as KbArticleGroupRequest; never truncate, never hit a DB error.
        $this->assertFits('question', $question, 500);
        $this->assertFits('answer', $answer, 10000);
        foreach ($keywords as $keyword) {
            $this->assertFits('keyword', $keyword, 100);
        }

        DB::transaction(function () use ($question, $answer, $keywords) {
            // Re-check under a lock: the translator calls take seconds and
            // another admin may have approved the target meanwhile.
            $target = KbArticle::where('translation_group', $this->translationGroup)
                ->where('language', $this->target)
                ->lockForUpdate()
                ->first();

            if ($target?->status === KbArticleStatus::Approved) {
                throw new KbTranslationRejected(self::APPROVED);
            }

            KbArticle::updateOrCreate(
                ['translation_group' => $this->translationGroup, 'language' => $this->target],
                [
                    'question' => $question,
                    'answer' => $answer,
                    'keywords' => $keywords,
                    'status' => KbArticleStatus::InReview->value,
                ],
            );
        });
    }

    private const APPROVED = 'The target version is approved. Change its status first to replace it with a machine translation.';

    private function assertFits(string $field, string $value, int $max): void
    {
        if (trim($value) === '') {
            throw new KbTranslationRejected('Translation returned empty text.');
        }

        if (mb_strlen($value) > $max) {
            throw new KbTranslationRejected("Translated {$field} is too long (max {$max}).");
        }
    }
}
