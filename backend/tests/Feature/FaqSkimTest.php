<?php

namespace Tests\Feature;

use App\Models\Agent;
use App\Models\Conversation;
use App\Models\Faq;
use App\Models\FaqGroup;
use App\Models\FaqQuery;
use App\Models\Inbox;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class FaqSkimTest extends TestCase
{
    use RefreshDatabase;

    private Inbox $inbox;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
        $this->inbox = Inbox::factory()->create(['bot_enabled' => false]);
    }

    private function start(array $extra = [], ?Inbox $inbox = null)
    {
        $inbox ??= $this->inbox;

        return $this->postJson("/api/v1/public/inboxes/{$inbox->slug}/conversations", array_merge([
            'message' => 'I need help',
            'meta' => ['page' => 'https://example.com/pricing'],
        ], $extra));
    }

    private function viewedIds(string $uuid): array
    {
        return Conversation::where('uuid', $uuid)->firstOrFail()
            ->viewedFaqs()->pluck('faqs.id')->all();
    }

    public function test_valid_viewed_ids_are_stored_in_order(): void
    {
        [$a, $b, $c] = Faq::factory()->count(3)->create();

        $uuid = $this->start(['viewed_faq_ids' => [$c->id, $a->id, $b->id, $c->id]])
            ->assertCreated()->json('data.uuid');

        $this->assertSame([$c->id, $a->id, $b->id], $this->viewedIds($uuid));
        $this->assertNotNull(
            Conversation::where('uuid', $uuid)->first()->viewedFaqs()->first()->pivot->viewed_at,
        );
    }

    public function test_unknown_unapproved_and_other_inbox_ids_are_dropped_and_chat_starts(): void
    {
        $ok = Faq::factory()->create();
        $draft = Faq::factory()->draft()->create();
        $other = Faq::factory()->create();
        FaqGroup::where('translation_group', $other->translation_group)
            ->update(['inbox_id' => Inbox::factory()->create()->id]);

        $uuid = $this->start(['viewed_faq_ids' => [999999, $draft->id, $other->id, $ok->id]])
            ->assertCreated()->json('data.uuid');

        $this->assertSame([$ok->id], $this->viewedIds($uuid));
    }

    public function test_faq_searches_are_trimmed_deduplicated_and_stored(): void
    {
        $uuid = $this->start(['faq_searches' => ['  Refund ', 'refund', 'a', '   ', 'Password reset']])
            ->assertCreated()->json('data.uuid');

        $meta = Conversation::where('uuid', $uuid)->firstOrFail()->meta;

        $this->assertSame(['Refund', 'Password reset'], $meta['faq_searches']);
        $this->assertSame('https://example.com/pricing', $meta['page']);
    }

    public function test_twenty_search_terms_are_kept_and_twenty_one_rejected(): void
    {
        $terms = array_map(fn ($i) => "term $i", range(1, 20));
        $uuid = $this->start(['faq_searches' => $terms])->assertCreated()->json('data.uuid');

        $this->assertCount(20, Conversation::where('uuid', $uuid)->first()->meta['faq_searches']);
        $this->start(['faq_searches' => [...$terms, 'term 21']])->assertUnprocessable();
    }

    public function test_faq_searches_do_not_create_faq_queries(): void
    {
        $this->start(['faq_searches' => ['refund policy']])->assertCreated();

        $this->assertSame(0, FaqQuery::count());
    }

    public function test_no_skim_data_leaves_meta_untouched(): void
    {
        $uuid = $this->start()->assertCreated()->json('data.uuid');

        $this->assertSame(['page' => 'https://example.com/pricing'], Conversation::where('uuid', $uuid)->first()->meta);
    }

    public function test_viewed_faqs_and_searches_not_exposed_on_public_show(): void
    {
        $faq = Faq::factory()->create();

        $created = $this->start(['viewed_faq_ids' => [$faq->id], 'faq_searches' => ['refund']])->assertCreated();
        $uuid = $created->json('data.uuid');

        $created->assertJsonMissingPath('data.viewed_faqs')->assertJsonMissingPath('data.faq_searches');
        $this->assertArrayNotHasKey('faq_searches', $created->json('data.meta'));

        $this->getJson("/api/v1/public/conversations/{$uuid}")
            ->assertOk()
            ->assertJsonMissingPath('data.viewed_faqs')
            ->assertJsonMissingPath('data.faq_searches')
            ->assertJsonMissingPath('data.meta.faq_searches');
    }

    public function test_viewed_faqs_and_searches_exposed_to_agent(): void
    {
        [$a, $b] = Faq::factory()->count(2)->create();
        $uuid = $this->start(['viewed_faq_ids' => [$b->id, $a->id], 'faq_searches' => ['refund']])
            ->assertCreated()->json('data.uuid');

        $user = User::factory()->for(Role::where('name', 'admin')->firstOrFail())->create();
        Agent::factory()->for($user)->create();
        Sanctum::actingAs($user);

        $this->getJson("/api/v1/agent/conversations/{$uuid}")
            ->assertOk()
            ->assertJsonPath('data.viewed_faqs', [
                ['id' => $b->id, 'question' => $b->question],
                ['id' => $a->id, 'question' => $a->question],
            ])
            ->assertJsonPath('data.faq_searches', ['refund']);
    }
}
