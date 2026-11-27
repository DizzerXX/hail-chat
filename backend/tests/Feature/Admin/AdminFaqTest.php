<?php

namespace Tests\Feature\Admin;

use App\Enums\FaqStatus;
use App\Models\Faq;
use App\Models\FaqCategory;
use App\Models\FaqGroup;
use App\Models\Inbox;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Support\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminFaqTest extends TestCase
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
        $response = $this->postJson('/api/v1/admin/faqs', [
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
        $this->assertSame(2, Faq::where('translation_group', $group)->count());
    }

    public function test_store_requires_at_least_one_language(): void
    {
        $this->postJson('/api/v1/admin/faqs', ['translations' => []])
            ->assertUnprocessable()
            ->assertJsonValidationErrors('translations');
    }

    public function test_update_upserts_a_missing_language_and_can_remove_one(): void
    {
        $ms = Faq::factory()->create();
        $group = $ms->translation_group;

        // Add EN to an ms-only group.
        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'translations' => [
                'en' => ['question' => 'English question?', 'answer' => 'English answer.', 'keywords' => ['en']],
            ],
        ])->assertOk()->assertJsonPath('data.translations.en.question', 'English question?');

        $this->assertSame(2, Faq::where('translation_group', $group)->count());

        // Remove BM explicitly.
        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'translations' => ['ms' => null],
        ])->assertOk()->assertJsonPath('data.translations.ms', null);

        $this->assertSame(1, Faq::where('translation_group', $group)->count());

        // Removing the last language is rejected.
        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'translations' => ['en' => null],
        ])->assertStatus(422);
    }

    public function test_destroy_removes_the_whole_group(): void
    {
        $ms = Faq::factory()->create();
        Faq::factory()->english()->inGroup($ms->translation_group)->create();

        $this->deleteJson("/api/v1/admin/faqs/{$ms->translation_group}")->assertNoContent();
        $this->assertDatabaseCount('faqs', 0);
    }

    public function test_index_groups_translations_and_searches_both_languages(): void
    {
        $ms = Faq::factory()->create(['question' => 'Bagaimana saya membatalkan langganan?']);
        Faq::factory()->english()->inGroup($ms->translation_group)->create([
            'question' => 'How do I cancel my subscription?',
        ]);
        Faq::factory()->create(['question' => 'Soalan lain sama sekali']);

        $this->getJson('/api/v1/admin/faqs')
            ->assertOk()
            ->assertJsonCount(2, 'data');

        $response = $this->getJson('/api/v1/admin/faqs?search=subscription')->assertOk();
        $this->assertCount(1, $response->json('data'));
        $this->assertSame(
            'Bagaimana saya membatalkan langganan?',
            $response->json('data.0.translations.ms.question'),
        );
    }

    public function test_unknown_group_is_not_found(): void
    {
        $this->putJson('/api/v1/admin/faqs/00000000-0000-0000-0000-000000000000', [
            'translations' => ['ms' => ['question' => 'X?', 'answer' => 'Y.']],
        ])->assertNotFound();

        $this->deleteJson('/api/v1/admin/faqs/00000000-0000-0000-0000-000000000000')->assertNotFound();
    }

    public function test_store_defaults_translations_to_draft_and_generates_slug(): void
    {
        $response = $this->postJson('/api/v1/admin/faqs', [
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
        $category = FaqCategory::factory()->create();
        $inbox = Inbox::factory()->create();

        $response = $this->postJson('/api/v1/admin/faqs', [
            'category_id' => $category->id,
            'slug' => 'custom-slug',
            'inbox_id' => $inbox->id,
            'reviewer_notes' => 'Check with billing.',
            'translations' => [
                'ms' => ['question' => 'Soalan?', 'answer' => 'Jawapan.', 'status' => 'in_review'],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.slug', 'custom-slug')
            ->assertJsonPath('data.category.id', $category->id)
            ->assertJsonPath('data.inbox_id', $inbox->id)
            ->assertJsonPath('data.reviewer_notes', 'Check with billing.')
            ->assertJsonPath('data.translations.ms.status', 'in_review');

        $this->assertSame(1, FaqGroup::where('slug', 'custom-slug')->count());
        $this->assertSame(1, FaqGroup::count());
        $this->assertNotNull($response->json('data.translation_group'));
    }

    public function test_update_sets_category_notes_and_per_language_status(): void
    {
        $ms = Faq::factory()->create();
        $group = $ms->translation_group;
        Faq::factory()->english()->inGroup($group)->create();
        $category = FaqCategory::factory()->create();

        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'category_id' => $category->id,
            'reviewer_notes' => 'Needs legal check.',
            'translations' => [
                'en' => ['question' => 'Q?', 'answer' => 'A.', 'status' => 'approved'],
                'ms' => ['question' => 'S?', 'answer' => 'J.', 'status' => 'in_review'],
            ],
        ])->assertOk();

        $this->assertSame(FaqStatus::Approved, Faq::where('translation_group', $group)->language('en')->first()->status);
        $this->assertSame(FaqStatus::InReview, Faq::where('translation_group', $group)->language('ms')->first()->status);
        $fresh = FaqGroup::where('translation_group', $group)->first();
        $this->assertSame($category->id, $fresh->category_id);
        $this->assertSame('Needs legal check.', $fresh->reviewer_notes);
    }

    public function test_update_without_status_keeps_current_status_and_new_language_is_draft(): void
    {
        $ms = Faq::factory()->create(['status' => FaqStatus::Approved]);
        $group = $ms->translation_group;

        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'translations' => [
                'ms' => ['question' => 'Baru?', 'answer' => 'Jawapan baru.'],
                'en' => ['question' => 'New?', 'answer' => 'New answer.'],
            ],
        ])->assertOk();

        $this->assertSame(FaqStatus::Approved, $ms->fresh()->status);
        $this->assertSame('Baru?', $ms->fresh()->question);
        $this->assertSame(FaqStatus::Draft, Faq::where('translation_group', $group)->language('en')->first()->status);
    }

    public function test_update_without_group_fields_leaves_them_untouched(): void
    {
        $ms = Faq::factory()->create();
        $group = $ms->translation_group;
        $category = FaqCategory::factory()->create();
        FaqGroup::where('translation_group', $group)->update(['category_id' => $category->id, 'reviewer_notes' => 'keep']);
        $slug = FaqGroup::where('translation_group', $group)->value('slug');

        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'translations' => ['ms' => ['question' => 'X?', 'answer' => 'Y.']],
        ])->assertOk();

        $fresh = FaqGroup::where('translation_group', $group)->first();
        $this->assertSame($category->id, $fresh->category_id);
        $this->assertSame('keep', $fresh->reviewer_notes);
        $this->assertSame($slug, $fresh->slug);
    }

    public function test_update_can_clear_category_and_notes_with_null(): void
    {
        $ms = Faq::factory()->create();
        $group = $ms->translation_group;
        FaqGroup::where('translation_group', $group)->update([
            'category_id' => FaqCategory::factory()->create()->id,
            'reviewer_notes' => 'x',
        ]);

        $this->putJson("/api/v1/admin/faqs/{$group}", [
            'category_id' => null,
            'reviewer_notes' => null,
            'translations' => ['ms' => ['question' => 'X?', 'answer' => 'Y.']],
        ])->assertOk()->assertJsonPath('data.category', null);

        $fresh = FaqGroup::where('translation_group', $group)->first();
        $this->assertNull($fresh->category_id);
        $this->assertNull($fresh->reviewer_notes);
    }

    public function test_index_filters_by_status_and_category(): void
    {
        $category = FaqCategory::factory()->create();

        $a = Faq::factory()->create(['status' => FaqStatus::Approved]);
        FaqGroup::where('translation_group', $a->translation_group)->update(['category_id' => $category->id]);
        Faq::factory()->english()->inGroup($a->translation_group)->create(['status' => FaqStatus::Draft]);

        Faq::factory()->create(['status' => FaqStatus::Draft]);

        $this->assertCount(2, $this->getJson('/api/v1/admin/faqs?status=draft')->json('data'));

        $approved = $this->getJson('/api/v1/admin/faqs?status=approved')->json('data');
        $this->assertCount(1, $approved);
        $this->assertSame($a->translation_group, $approved[0]['translation_group']);

        $byCategory = $this->getJson("/api/v1/admin/faqs?category_id={$category->id}")->json('data');
        $this->assertCount(1, $byCategory);
        $this->assertSame($a->translation_group, $byCategory[0]['translation_group']);
        $this->assertSame($category->id, $byCategory[0]['category']['id']);

        $this->assertCount(0, $this->getJson('/api/v1/admin/faqs?status=needs_update')->json('data'));
        $this->getJson('/api/v1/admin/faqs?status=bogus')->assertUnprocessable();
    }

    public function test_index_filters_by_inbox(): void
    {
        $inbox = Inbox::factory()->create();
        $scoped = Faq::factory()->create();
        FaqGroup::where('translation_group', $scoped->translation_group)->update(['inbox_id' => $inbox->id]);
        Faq::factory()->create();

        $data = $this->getJson("/api/v1/admin/faqs?inbox_id={$inbox->id}")->json('data');
        $this->assertCount(1, $data);
        $this->assertSame($scoped->translation_group, $data[0]['translation_group']);
    }

    public function test_faq_inbox_list_is_available_to_supervisor_and_returns_only_id_name_slug(): void
    {
        $supervisor = Role::where('name', 'supervisor')->first();
        $this->assertTrue($supervisor->permissions->contains('name', 'faqs.manage'));
        $this->assertFalse($supervisor->permissions->contains('name', 'inboxes.manage'));
        Sanctum::actingAs(User::factory()->for($supervisor)->create());

        $zeta = Inbox::factory()->create(['name' => 'Zeta', 'slug' => 'zeta']);
        $alpha = Inbox::factory()->create(['name' => 'Alpha', 'slug' => 'alpha']);
        Inbox::factory()->create(['name' => 'Hidden', 'is_active' => false]);

        $response = $this->getJson('/api/v1/admin/faqs/inboxes')->assertOk();

        $this->assertSame(
            [
                ['id' => $alpha->id, 'name' => 'Alpha', 'slug' => 'alpha'],
                ['id' => $zeta->id, 'name' => 'Zeta', 'slug' => 'zeta'],
            ],
            $response->json('data'),
        );
    }

    public function test_agent_without_faqs_manage_cannot_list_faq_inboxes(): void
    {
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'agent')->first())->create());

        $this->getJson('/api/v1/admin/faqs/inboxes')->assertForbidden();
    }

    public function test_group_only_edit_moves_updated_at(): void
    {
        $this->travelTo(now()->subDays(10));
        $old = Faq::factory()->create();
        $other = Faq::factory()->create();
        $this->travelBack();

        $category = FaqCategory::factory()->create();

        // Group-only edit: the translation is resent unchanged, as the dialog does.
        $response = $this->putJson("/api/v1/admin/faqs/{$old->translation_group}", [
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

        $data = $this->getJson('/api/v1/admin/faqs')->json('data');
        $this->assertSame($old->translation_group, $data[0]['translation_group']);
        $this->assertSame($other->translation_group, $data[1]['translation_group']);
        $this->assertTrue(Carbon::parse($data[0]['updated_at'])->isAfter(now()->subMinute()));
    }

    public function test_slug_must_be_unique(): void
    {
        $existing = Faq::factory()->create();
        $slug = FaqGroup::where('translation_group', $existing->translation_group)->value('slug');

        $this->postJson('/api/v1/admin/faqs', [
            'slug' => $slug,
            'translations' => ['en' => ['question' => 'Q?', 'answer' => 'A.']],
        ])->assertUnprocessable()->assertJsonValidationErrors('slug');

        // Own slug is fine on update.
        $this->putJson("/api/v1/admin/faqs/{$existing->translation_group}", [
            'slug' => $slug,
            'translations' => ['ms' => ['question' => 'Q?', 'answer' => 'A.']],
        ])->assertOk();

        $other = Faq::factory()->create();
        $this->putJson("/api/v1/admin/faqs/{$other->translation_group}", [
            'slug' => $slug,
            'translations' => ['ms' => ['question' => 'Q?', 'answer' => 'A.']],
        ])->assertUnprocessable()->assertJsonValidationErrors('slug');
    }

    public function test_slug_must_be_url_safe(): void
    {
        $this->postJson('/api/v1/admin/faqs', [
            'slug' => 'not a slug!',
            'translations' => ['en' => ['question' => 'Q?', 'answer' => 'A.']],
        ])->assertUnprocessable()->assertJsonValidationErrors('slug');
    }

    public function test_destroy_deletes_the_group_row_and_frees_the_slug(): void
    {
        $ms = Faq::factory()->create();
        $group = $ms->translation_group;
        $slug = FaqGroup::where('translation_group', $group)->value('slug');

        $this->deleteJson("/api/v1/admin/faqs/{$group}")->assertNoContent();

        $this->assertDatabaseMissing('faq_groups', ['translation_group' => $group]);
        $this->assertDatabaseCount('faqs', 0);

        $this->postJson('/api/v1/admin/faqs', [
            'slug' => $slug,
            'translations' => ['en' => ['question' => 'Q?', 'answer' => 'A.']],
        ])->assertCreated()->assertJsonPath('data.slug', $slug);
    }
}
