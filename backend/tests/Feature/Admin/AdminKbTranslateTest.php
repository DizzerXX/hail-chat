<?php

namespace Tests\Feature\Admin;

use App\Contracts\TranslationDriver;
use App\Enums\KbArticleStatus;
use App\Exceptions\TranslationException;
use App\Jobs\TranslateKbArticle;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminKbTranslateTest extends TestCase
{
    use RefreshDatabase;

    private string $group = '7d1c1f0e-5b1e-4d5e-9c53-2f0f6a1a1111';

    protected function setUp(): void
    {
        parent::setUp();

        Cache::flush();
        $this->seed(RolePermissionSeeder::class);
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'admin')->first())->create());
        config(['translation.enabled' => true, 'translation.method' => 'manual']);

        // A real driver implementation of the contract, no mocking framework.
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                return "[{$target}] {$text}";
            }
        });
    }

    private function source(): KbArticle
    {
        return KbArticle::create([
            'translation_group' => $this->group,
            'language' => 'ms',
            'question' => 'Apa itu?',
            'answer' => 'Ini jawapan.',
            'keywords' => ['kata', 'laluan'],
            'status' => KbArticleStatus::Approved->value,
        ]);
    }

    private function url(?string $group = null): string
    {
        return '/api/v1/admin/kb/articles/'.($group ?? $this->group).'/translate';
    }

    public function test_translate_returns_202_and_row_ends_in_review_with_pending_cleared(): void
    {
        $this->source();

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(202)
            ->assertJsonPath('data.translations.en.question', '[en] Apa itu?')
            ->assertJsonPath('data.translations.en.answer', '[en] Ini jawapan.')
            ->assertJsonPath('data.translations.en.keywords', ['[en] kata', '[en] laluan'])
            ->assertJsonPath('data.translations.en.status', 'in_review')
            ->assertJsonPath('data.translations.ms.status', 'approved')
            ->assertJsonPath('data.pending_translations', []);

        $this->assertSame(KbArticleStatus::InReview, KbArticle::where('language', 'en')->firstOrFail()->status);
    }

    public function test_translate_overwrites_unapproved_target(): void
    {
        $this->source();
        KbArticle::create([
            'translation_group' => $this->group,
            'language' => 'en',
            'question' => 'Old',
            'answer' => 'Old answer',
            'keywords' => [],
            'status' => KbArticleStatus::Draft->value,
        ]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertSame(1, KbArticle::where('language', 'en')->count());
        $this->assertSame('[en] Apa itu?', KbArticle::where('language', 'en')->firstOrFail()->question);
    }

    public function test_translate_refuses_to_overwrite_approved(): void
    {
        $this->source();
        KbArticle::create([
            'translation_group' => $this->group,
            'language' => 'en',
            'question' => 'Keep me',
            'answer' => 'Approved text',
            'keywords' => [],
            'status' => KbArticleStatus::Approved->value,
        ]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(409);

        $this->assertSame('Keep me', KbArticle::where('language', 'en')->firstOrFail()->question);
    }

    public function test_translator_failure_records_failed_with_message_and_writes_no_row(): void
    {
        $this->source();
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                throw new TranslationException('Translation server unreachable.');
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertFailed('Translation server unreachable.');
        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_disabled_translation_returns_503_and_writes_nothing(): void
    {
        $this->source();
        config(['translation.enabled' => false]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(503)
            ->assertJsonPath('message', 'Translation is not configured.');

        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_method_none_returns_503_and_writes_nothing(): void
    {
        $this->source();
        config(['translation.enabled' => true, 'translation.method' => 'none']);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(503)
            ->assertJsonPath('message', 'Translation is not configured.');

        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_empty_translation_records_failed_and_writes_nothing(): void
    {
        $this->source();
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                return $text === 'Ini jawapan.' ? '  ' : "[{$target}] {$text}";
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertFailed('Translation returned empty text.');

        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_same_source_and_target_is_unprocessable(): void
    {
        $this->source();

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'ms'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('target');
    }

    public function test_unknown_language_is_unprocessable(): void
    {
        $this->source();

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'fr'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('target');
    }

    public function test_missing_source_row_is_unprocessable(): void
    {
        $this->source();

        $this->postJson($this->url(), ['source' => 'en', 'target' => 'ms'])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('source');
    }

    public function test_empty_keywords_are_skipped_and_empty_results_dropped(): void
    {
        $this->source()->update(['keywords' => ['kata', '', '  ']]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(202)
            ->assertJsonPath('data.translations.en.keywords', ['[en] kata']);
    }

    public function test_non_uuid_group_is_not_found(): void
    {
        $this->postJson($this->url('not-a-uuid'), ['source' => 'ms', 'target' => 'en'])
            ->assertNotFound();
    }

    public function test_agent_without_kb_manage_is_forbidden(): void
    {
        $this->source();
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'agent')->first())->create());

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertForbidden();
    }

    private function assertFailed(string $error, string $language = 'en'): void
    {
        $pending = KbArticleGroup::where('translation_group', $this->group)->firstOrFail()->pending_translations;

        $this->assertEquals(['status' => 'failed', 'error' => $error], $pending[$language] ?? null);
    }

    public function test_second_translate_while_queued_is_409(): void
    {
        $this->source();
        KbArticleGroup::where('translation_group', $this->group)->firstOrFail();
        KbArticleGroup::setPending($this->group, 'en', ['status' => 'queued', 'queued_at' => time()]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(409)
            ->assertJsonPath('message', 'A translation to this language is already in progress.');

        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_stale_queued_entry_can_be_requeued_but_a_fresh_one_cannot(): void
    {
        $this->source();
        KbArticleGroup::setPending($this->group, 'en', ['status' => 'queued', 'queued_at' => time() - 100]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(409);

        KbArticleGroup::setPending($this->group, 'en', ['status' => 'queued', 'queued_at' => time() - 301]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(202)
            ->assertJsonPath('data.pending_translations', []);
        $this->assertSame('[en] Apa itu?', KbArticle::where('language', 'en')->firstOrFail()->question);
    }

    public function test_markqueued_records_queued_at(): void
    {
        $this->source();
        KbArticleGroup::firstOrCreate(['translation_group' => $this->group], ['slug' => 'x']);

        $this->assertTrue(KbArticleGroup::markQueued($this->group, 'en'));
        $entry = KbArticleGroup::where('translation_group', $this->group)->firstOrFail()->pending_translations['en'];

        $this->assertSame('queued', $entry['status']);
        $this->assertEqualsWithDelta(time(), $entry['queued_at'], 5);
    }

    public function test_dispatch_failure_clears_the_queued_key(): void
    {
        $this->source();
        // A real redis queue connection pointed at a closed port: dispatch throws
        // (connection refused) without any mocking.
        config([
            'database.redis.unreachable' => ['host' => '127.0.0.1', 'port' => 1, 'database' => 0, 'timeout' => 1],
            'queue.connections.unreachable' => ['driver' => 'redis', 'connection' => 'unreachable', 'queue' => 'default', 'retry_after' => 180],
            'queue.default' => 'unreachable',
        ]);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(500);

        $group = KbArticleGroup::where('translation_group', $this->group)->firstOrFail();
        $this->assertArrayNotHasKey('en', $group->pending_translations);

        // Retry is not blocked.
        config(['queue.default' => 'sync']);
        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);
    }

    public function test_unexpected_exception_records_generic_failure_not_its_message(): void
    {
        $this->source();
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                throw new \RuntimeException('SQLSTATE[23505] secret internals');
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en']);

        $this->assertFailed('Translation failed.');
        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_retry_after_failed_is_accepted(): void
    {
        $this->source();
        KbArticleGroup::setPending($this->group, 'en', ['status' => 'failed', 'error' => 'Down.']);

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(202)
            ->assertJsonPath('data.pending_translations', []);

        $this->assertSame('[en] Apa itu?', KbArticle::where('language', 'en')->firstOrFail()->question);
    }

    public function test_pending_languages_are_written_independently(): void
    {
        $this->source();
        KbArticleGroup::setPending($this->group, 'ms', ['status' => 'queued']);
        KbArticleGroup::setPending($this->group, 'en', ['status' => 'failed', 'error' => 'x']);
        KbArticleGroup::clearPending($this->group, 'en');

        $this->assertSame(['ms' => ['status' => 'queued']], KbArticleGroup::where('translation_group', $this->group)->firstOrFail()->pending_translations);
    }

    public function test_failed_hook_records_timeout(): void
    {
        $this->source();
        KbArticleGroup::setPending($this->group, 'en', ['status' => 'queued']);

        (new TranslateKbArticle($this->group, 'ms', 'en'))->failed(new \Illuminate\Queue\TimeoutExceededException('x'));

        $this->assertFailed('Translation timed out.');
    }

    public function test_group_payload_includes_empty_pending_object(): void
    {
        $this->source();

        $this->getJson('/api/v1/admin/kb/articles')
            ->assertOk()
            ->assertJsonPath('data.0.pending_translations', []);
    }

    private function target(KbArticleStatus $status): KbArticle
    {
        return KbArticle::create([
            'translation_group' => $this->group,
            'language' => 'en',
            'question' => 'Keep me',
            'answer' => 'Existing answer',
            'keywords' => ['old'],
            'status' => $status->value,
        ]);
    }

    public function test_approved_target_never_reaches_the_translator(): void
    {
        $this->source();
        $this->target(KbArticleStatus::Approved);
        $calls = new \ArrayObject();
        $this->app->bind(TranslationDriver::class, fn () => new class ($calls) implements TranslationDriver {
            public function __construct(private \ArrayObject $calls)
            {
            }

            public function translate(string $text, string $source, string $target): string
            {
                $this->calls[] = $text;

                return $text;
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(409);

        $this->assertCount(0, $calls);
    }

    public function test_target_approved_during_translation_is_not_overwritten_and_records_failed(): void
    {
        $this->source();
        $target = $this->target(KbArticleStatus::Draft);
        // Another admin approves the target while the translator is busy.
        $this->app->bind(TranslationDriver::class, fn () => new class ($target->id) implements TranslationDriver {
            public function __construct(private int $id)
            {
            }

            public function translate(string $text, string $source, string $target): string
            {
                KbArticle::whereKey($this->id)->update(['status' => KbArticleStatus::Approved->value]);

                return "[{$target}] {$text}";
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertFailed('The target version is approved. Change its status first to replace it with a machine translation.');
        $fresh = $target->fresh();
        $this->assertSame(KbArticleStatus::Approved, $fresh->status);
        $this->assertSame('Keep me', $fresh->question);
    }

    public function test_failure_on_a_keyword_after_the_question_writes_nothing(): void
    {
        $this->source();
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                if ($text === 'kata') {
                    throw new TranslationException('Keyword failed.');
                }

                return "[{$target}] {$text}";
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertFailed('Keyword failed.');

        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_failure_leaves_an_existing_unapproved_target_unchanged(): void
    {
        $this->source();
        $target = $this->target(KbArticleStatus::Draft);
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                throw new TranslationException('Down.');
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertFailed('Down.');

        $fresh = $target->fresh();
        $this->assertSame('Keep me', $fresh->question);
        $this->assertSame(['old'], $fresh->keywords);
        $this->assertSame(KbArticleStatus::Draft, $fresh->status);
    }

    public function test_overlong_translated_question_records_failed_and_writes_nothing(): void
    {
        $this->source();
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                return $text === 'Apa itu?' ? str_repeat('x', 501) : "[{$target}] {$text}";
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])->assertStatus(202);

        $this->assertFailed('Translated question is too long (max 500).');

        $this->assertSame(0, KbArticle::where('language', 'en')->count());
    }

    public function test_duplicate_translated_keywords_are_stored_once(): void
    {
        $this->source()->update(['keywords' => ['a', 'b']]);
        $this->app->bind(TranslationDriver::class, fn () => new class () implements TranslationDriver {
            public function translate(string $text, string $source, string $target): string
            {
                return in_array($text, ['a', 'b'], true) ? ($text === 'a' ? 'Same' : 'same') : "[{$target}] {$text}";
            }
        });

        $this->postJson($this->url(), ['source' => 'ms', 'target' => 'en'])
            ->assertStatus(202)
            ->assertJsonPath('data.translations.en.keywords', ['Same']);
    }
}
