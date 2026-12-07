<?php

namespace Tests\Feature\Admin;

use App\Enums\KbArticleStatus;
use App\Models\KbArticle;
use App\Models\KbCategory;
use App\Models\KbArticleGroup;
use App\Models\Inbox;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Support\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminKbArticleTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'admin')->first())->create());
    }

    public function test_store_creates_both_language_versions_in_one_group(): void
    {
        $response = $this->postJson('/api/v1/admin/kb/articles', [
            'audience' => 'customer',
            'translations' => [
                'ms' => [
                    'question' => 'Bagaimana saya menetapkan semula kata laluan?',
                    'answer' => 'Klik "Lupa kata laluan".',
                    'keywords' => ['kata laluan', 'lupa'],
                ],
                'en' => [
                    'question' => 'How do I reset my password?',
                    'answer' => 'Click "Forgot password".',
                    'keywords' => ['password', 'forgot'],
                ],
            ],
        ]);

        $response->assertCreated()
            ->assertJsonPath('data.translations.ms.question', 'Bagaimana saya menetapkan semula kata laluan?')
            ->assertJsonPath('data.translations.en.question', 'How do I reset my password?');

        $group = $response->json('data.translation_group');
        $this->assertSame(2, KbArticle::where('translation_group', $group)->count());
    }

    public function test_store_requires_at_least_one_language(): void
    {
        $this->postJson('/api/v1/admin/kb/articles', ['translations' => []])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('translations');
    }

    public function test_update_upserts_a_missing_language_and_can_remove_one(): void
    {
        $ms = KbArticle::factory()->create();
        $group = $ms->translation_group;

        // Add EN to an ms-only group.
        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'translations' => [
                'en' => ['question' => 'English question?', 'answer' => 'English answer.', 'keywords' => ['en']],
            ],
        ])->assertOk()->assertJsonPath('data.translations.en.question', 'English question?');

        $this->assertSame(2, KbArticle::where('translation_group', $group)->count());

        // Remove BM explicitly.
        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'translations' => ['ms' => null],
        ])->assertOk()->assertJsonPath('data.translations.ms', null);

        $this->assertSame(1, KbArticle::where('translation_group', $group)->count());

        // Removing the last language is rejected.
        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'translations' => ['en' => null],
        ])->assertStatus(422);
    }

    public function test_destroy_removes_the_whole_group(): void
    {
        $ms = KbArticle::factory()->create();
        KbArticle::factory()->english()->inGroup($ms->translation_group)->create();

        $this->deleteJson("/api/v1/admin/kb/articles/{$ms->translation_group}")->assertNoContent();
        $this->assertDatabaseCount('kb_articles', 0);
    }

    public function test_index_groups_translations_and_searches_both_languages(): void
    {
        $ms = KbArticle::factory()->create(['question' => 'Bagaimana saya membatalkan langganan?']);
        KbArticle::factory()->english()->inGroup($ms->translation_group)->create([
            'question' => 'How do I cancel my subscription?',
        ]);
        KbArticle::factory()->create(['question' => 'Soalan lain sama sekali']);

        $this->getJson('/api/v1/admin/kb/articles')
            ->assertOk()
            ->assertJsonCount(2, 'data');

        $response = $this->getJson('/api/v1/admin/kb/articles?search=subscription')->assertOk();
        $this->assertCount(1, $response->json('data'));
        $this->assertSame(
            'Bagaimana saya membatalkan langganan?',
            $response->json('data.0.translations.ms.question'),
        );
    }

    public function test_unknown_group_is_not_found(): void
    {
        $this->putJson('/api/v1/admin/kb/articles/00000000-0000-0000-0000-000000000000', [
            'translations' => ['ms' => ['question' => 'X?', 'answer' => 'Y.']],
        ])->assertNotFound();

        $this->deleteJson('/api/v1/admin/kb/articles/00000000-0000-0000-0000-000000000000')->assertNotFound();
    }

    public function test_store_defaults_translations_to_draft_and_generates_slug(): void
    {
        $response = $this->postJson('/api/v1/admin/kb/articles', [
            'audience' => 'customer',
            'translations' => [
                'en' => ['question' => 'How do I reset my password?', 'answer' => 'Click it.'],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.translations.en.status', 'draft');

        $this->assertSame('how-do-i-reset-my-password', $response->json('data.slug'));
        $this->assertNull($response->json('data.category'));
    }

    public function test_store_writes_group_fields(): void
    {
        $category = KbCategory::factory()->create();
        $inbox = Inbox::factory()->create();

        $response = $this->postJson('/api/v1/admin/kb/articles', [
            'audience' => 'customer',
            'category_id' => $category->id,
            'inbox_id' => $inbox->id,
            'reviewer_notes' => 'Check with billing.',
            'translations' => [
                'ms' => ['question' => 'Soalan?', 'answer' => 'Jawapan.', 'status' => 'in_review'],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.slug', 'soalan')
            ->assertJsonPath('data.category.id', $category->id)
            ->assertJsonPath('data.inbox_id', $inbox->id)
            ->assertJsonPath('data.reviewer_notes', 'Check with billing.')
            ->assertJsonPath('data.translations.ms.status', 'in_review');

        $this->assertSame(1, KbArticleGroup::where('slug', 'soalan')->count());
        $this->assertSame(1, KbArticleGroup::count());
        $this->assertNotNull($response->json('data.translation_group'));
    }

    public function test_update_sets_category_notes_and_per_language_status(): void
    {
        $ms = KbArticle::factory()->create(['status' => KbArticleStatus::InReview]);
        $group = $ms->translation_group;
        KbArticle::factory()->english()->inGroup($group)->create(['status' => KbArticleStatus::InReview]);
        $category = KbCategory::factory()->create();

        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'category_id' => $category->id,
            'reviewer_notes' => 'Needs legal check.',
            'translations' => [
                'en' => ['question' => 'Q?', 'answer' => 'A.', 'status' => 'approved'],
                'ms' => ['question' => 'S?', 'answer' => 'J.', 'status' => 'in_review'],
            ],
        ])->assertOk();

        $this->assertSame(KbArticleStatus::Approved, KbArticle::where('translation_group', $group)->language('en')->first()->status);
        $this->assertSame(KbArticleStatus::InReview, KbArticle::where('translation_group', $group)->language('ms')->first()->status);
        $fresh = KbArticleGroup::where('translation_group', $group)->first();
        $this->assertSame($category->id, $fresh->category_id);
        $this->assertSame('Needs legal check.', $fresh->reviewer_notes);
    }

    public function test_update_without_status_keeps_current_status_and_new_language_is_draft(): void
    {
        $ms = KbArticle::factory()->create(['status' => KbArticleStatus::Approved]);
        $group = $ms->translation_group;

        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'translations' => [
                'ms' => ['question' => 'Baru?', 'answer' => 'Jawapan baru.'],
                'en' => ['question' => 'New?', 'answer' => 'New answer.'],
            ],
        ])->assertOk();

        $this->assertSame(KbArticleStatus::Approved, $ms->fresh()->status);
        $this->assertSame('Baru?', $ms->fresh()->question);
        $this->assertSame(KbArticleStatus::Draft, KbArticle::where('translation_group', $group)->language('en')->first()->status);
    }

    public function test_update_without_group_fields_leaves_them_untouched(): void
    {
        $ms = KbArticle::factory()->create();
        $group = $ms->translation_group;
        $category = KbCategory::factory()->create();
        KbArticleGroup::where('translation_group', $group)->update(['category_id' => $category->id, 'reviewer_notes' => 'keep']);
        $slug = KbArticleGroup::where('translation_group', $group)->value('slug');

        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'translations' => ['ms' => ['question' => 'X?', 'answer' => 'Y.']],
        ])->assertOk();

        $fresh = KbArticleGroup::where('translation_group', $group)->first();
        $this->assertSame($category->id, $fresh->category_id);
        $this->assertSame('keep', $fresh->reviewer_notes);
        $this->assertSame($slug, $fresh->slug);
    }

    public function test_update_can_clear_category_and_notes_with_null(): void
    {
        $ms = KbArticle::factory()->create();
        $group = $ms->translation_group;
        KbArticleGroup::where('translation_group', $group)->update([
            'category_id' => KbCategory::factory()->create()->id,
            'reviewer_notes' => 'x',
        ]);

        $this->putJson("/api/v1/admin/kb/articles/{$group}", [
            'category_id' => null,
            'reviewer_notes' => null,
            'translations' => ['ms' => ['question' => 'X?', 'answer' => 'Y.']],
        ])->assertOk()->assertJsonPath('data.category', null);

        $fresh = KbArticleGroup::where('translation_group', $group)->first();
        $this->assertNull($fresh->category_id);
        $this->assertNull($fresh->reviewer_notes);
    }

    public function test_index_filters_by_status_and_category(): void
    {
        $category = KbCategory::factory()->create();

        $a = KbArticle::factory()->create(['status' => KbArticleStatus::Approved]);
        KbArticleGroup::where('translation_group', $a->translation_group)->update(['category_id' => $category->id]);
        KbArticle::factory()->english()->inGroup($a->translation_group)->create(['status' => KbArticleStatus::Draft]);

        KbArticle::factory()->create(['status' => KbArticleStatus::Draft]);

        $this->assertCount(2, $this->getJson('/api/v1/admin/kb/articles?status=draft')->json('data'));

        $approved = $this->getJson('/api/v1/admin/kb/articles?status=approved')->json('data');
        $this->assertCount(1, $approved);
        $this->assertSame($a->translation_group, $approved[0]['translation_group']);

        $byCategory = $this->getJson("/api/v1/admin/kb/articles?category_id={$category->id}")->json('data');
        $this->assertCount(1, $byCategory);
        $this->assertSame($a->translation_group, $byCategory[0]['translation_group']);
        $this->assertSame($category->id, $byCategory[0]['category']['id']);

        $this->assertCount(0, $this->getJson('/api/v1/admin/kb/articles?status=needs_update')->json('data'));
        $this->getJson('/api/v1/admin/kb/articles?status=bogus')->assertUnprocessable();
    }

    public function test_index_filters_by_inbox(): void
    {
        $inbox = Inbox::factory()->create();
        $scoped = KbArticle::factory()->create();
        KbArticleGroup::where('translation_group', $scoped->translation_group)->update(['inbox_id' => $inbox->id]);
        KbArticle::factory()->create();

        $data = $this->getJson("/api/v1/admin/kb/articles?inbox_id={$inbox->id}")->json('data');
        $this->assertCount(1, $data);
        $this->assertSame($scoped->translation_group, $data[0]['translation_group']);
    }

    public function test_kb_article_inbox_list_is_available_to_supervisor_and_returns_only_id_name_slug(): void
    {
        $supervisor = Role::where('name', 'supervisor')->first();
        $this->assertTrue($supervisor->permissions->contains('name', 'kb.manage'));
        $this->assertFalse($supervisor->permissions->contains('name', 'inboxes.manage'));
        Sanctum::actingAs(User::factory()->for($supervisor)->create());

        $zeta = Inbox::factory()->create(['name' => 'Zeta', 'slug' => 'zeta']);
        $alpha = Inbox::factory()->create(['name' => 'Alpha', 'slug' => 'alpha']);
        Inbox::factory()->create(['name' => 'Hidden', 'is_active' => false]);

        $response = $this->getJson('/api/v1/admin/kb/articles/inboxes')->assertOk();

        $this->assertSame(
            [
                ['id' => $alpha->id, 'name' => 'Alpha', 'slug' => 'alpha'],
                ['id' => $zeta->id, 'name' => 'Zeta', 'slug' => 'zeta'],
            ],
            $response->json('data'),
        );
    }

    public function test_agent_without_kb_manage_cannot_list_kb_article_inboxes(): void
    {
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'agent')->first())->create());

        $this->getJson('/api/v1/admin/kb/articles/inboxes')->assertForbidden();
    }

    public function test_group_only_edit_moves_updated_at(): void
    {
        $this->travelTo(now()->subDays(10));
        $old = KbArticle::factory()->create();
        $other = KbArticle::factory()->create();
        $this->travelBack();

        $category = KbCategory::factory()->create();

        // Group-only edit: the translation is resent unchanged, as the dialog does.
        $response = $this->putJson("/api/v1/admin/kb/articles/{$old->translation_group}", [
            'category_id' => $category->id,
            'translations' => [
                $old->language => [
                    'question' => $old->question,
                    'answer' => $old->answer,
                    'keywords' => $old->keywords,
                    'status' => $old->status->value,
                ],
            ],
        ])->assertOk();

        $this->assertTrue(
            Carbon::parse($response->json('data.updated_at'))->isAfter(now()->subMinute()),
        );

        $data = $this->getJson('/api/v1/admin/kb/articles')->json('data');
        $this->assertSame($old->translation_group, $data[0]['translation_group']);
        $this->assertSame($other->translation_group, $data[1]['translation_group']);
        $this->assertTrue(Carbon::parse($data[0]['updated_at'])->isAfter(now()->subMinute()));
    }

    public function test_slug_is_generated_and_a_sent_slug_is_ignored(): void
    {
        $existing = KbArticle::factory()->create(['question' => 'How do I pay?']);
        $slug = KbArticleGroup::where('translation_group', $existing->translation_group)->value('slug');

        $created = $this->postJson('/api/v1/admin/kb/articles', [
            'audience' => 'customer',
            'slug' => 'custom-slug',
            'translations' => ['en' => ['question' => 'How do I pay?', 'answer' => 'A.']],
        ])->assertCreated()->assertJsonPath('data.slug', $slug.'-2');

        $this->putJson("/api/v1/admin/kb/articles/{$existing->translation_group}", [
            'slug' => 'another-slug',
            'translations' => ['ms' => ['question' => 'Soalan baru?', 'answer' => 'A.']],
        ])->assertOk()->assertJsonPath('data.slug', $slug);

        $this->assertDatabaseMissing('kb_article_groups', ['slug' => 'custom-slug']);
        $this->assertDatabaseMissing('kb_article_groups', ['slug' => 'another-slug']);
        $this->assertNotNull($created->json('data.translation_group'));
    }

    public function test_new_version_must_start_as_draft_or_in_review(): void
    {
        foreach (['draft', 'in_review'] as $status) {
            $this->postJson('/api/v1/admin/kb/articles', [
                'audience' => 'customer',
                'translations' => ['en' => ['question' => "Q $status?", 'answer' => 'A.', 'status' => $status]],
            ])->assertCreated()->assertJsonPath('data.translations.en.status', $status);
        }

        foreach (['needs_update', 'approved'] as $status) {
            $this->postJson('/api/v1/admin/kb/articles', [
                'audience' => 'customer',
                'translations' => ['en' => ['question' => 'Q?', 'answer' => 'A.', 'status' => $status]],
            ])->assertUnprocessable()->assertJsonValidationErrors('translations.en.status');
        }

        // A language added to an existing article is new too.
        $ms = KbArticle::factory()->create(['status' => KbArticleStatus::Approved]);
        $this->putJson("/api/v1/admin/kb/articles/{$ms->translation_group}", [
            'translations' => ['en' => ['question' => 'Q?', 'answer' => 'A.', 'status' => 'approved']],
        ])->assertUnprocessable()->assertJsonValidationErrors('translations.en.status');
    }

    /**
     * @return array<string, array{string, string, bool}>
     */
    public static function statusMoves(): array
    {
        return [
            'draft to in review' => ['draft', 'in_review', true],
            'draft to needs update' => ['draft', 'needs_update', false],
            'draft to approved' => ['draft', 'approved', false],
            'in review to needs update' => ['in_review', 'needs_update', true],
            'in review to approved' => ['in_review', 'approved', true],
            'in review to draft' => ['in_review', 'draft', false],
            'needs update to in review' => ['needs_update', 'in_review', true],
            'needs update to approved' => ['needs_update', 'approved', true],
            'needs update to draft' => ['needs_update', 'draft', false],
            'approved to needs update' => ['approved', 'needs_update', true],
            'approved to in review' => ['approved', 'in_review', false],
            'approved to draft' => ['approved', 'draft', false],
            'approved stays approved' => ['approved', 'approved', true],
            'in review stays in review' => ['in_review', 'in_review', true],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('statusMoves')]
    public function test_status_follows_the_review_flow(string $from, string $to, bool $allowed): void
    {
        $ms = KbArticle::factory()->create(['status' => KbArticleStatus::from($from)]);

        $response = $this->putJson("/api/v1/admin/kb/articles/{$ms->translation_group}", [
            'translations' => ['ms' => ['question' => 'Soalan?', 'answer' => 'Jawapan.', 'status' => $to]],
        ]);

        if ($allowed) {
            $response->assertOk()->assertJsonPath('data.translations.ms.status', $to);
        } else {
            $response->assertUnprocessable()->assertJsonValidationErrors('translations.ms.status');
            $this->assertSame($from, $ms->fresh()->status->value);
        }
    }

    public function test_destroy_deletes_the_group_row_and_frees_the_slug(): void
    {
        $ms = KbArticle::factory()->create(['question' => 'Q?']);
        $group = $ms->translation_group;
        $slug = KbArticleGroup::where('translation_group', $group)->value('slug');

        $this->deleteJson("/api/v1/admin/kb/articles/{$group}")->assertNoContent();

        $this->assertDatabaseMissing('kb_article_groups', ['translation_group' => $group]);
        $this->assertDatabaseCount('kb_articles', 0);

        $this->postJson('/api/v1/admin/kb/articles', [
            'audience' => 'customer',
            'translations' => ['en' => ['question' => 'Q?', 'answer' => 'A.']],
        ])->assertCreated()->assertJsonPath('data.slug', $slug);
    }
}
