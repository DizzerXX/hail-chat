<?php

namespace Tests\Feature;

use App\Models\Agent;
use App\Models\Conversation;
use App\Models\Inbox;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use App\Models\Role;
use App\Models\User;
use App\Services\Kb\KbMatcher;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KbAudienceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
    }

    private function agentsArticle(array $attributes = []): KbArticle
    {
        $article = KbArticle::factory()->create($attributes);
        KbArticleGroup::where('translation_group', $article->translation_group)->update(['audience' => 'agents']);

        return $article;
    }

    private function agentConversation(Inbox $inbox): array
    {
        $user = User::factory()->for(Role::where('name', 'agent')->firstOrFail())->create();
        $agent = Agent::factory()->for($user)->create();
        Sanctum::actingAs($user);

        $conversation = Conversation::factory()->active()->create([
            'assigned_agent_id' => $agent->id,
            'inbox_id' => $inbox->id,
            'language' => 'ms',
        ]);

        return [$conversation, $agent];
    }

    public function test_existing_groups_migrate_to_customer(): void
    {
        $this->assertTrue(Schema::hasColumn('kb_article_groups', 'audience'));

        $article = KbArticle::factory()->create();

        $this->assertSame('customer', KbArticleGroup::where('translation_group', $article->translation_group)->value('audience'));
    }

    public function test_public_list_hides_agents_articles(): void
    {
        $inbox = Inbox::factory()->create();
        $visible = KbArticle::factory()->create();
        $hidden = $this->agentsArticle();

        $ids = collect($this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles?language=ms")->assertOk()->json('data'))->pluck('id');

        $this->assertTrue($ids->contains($visible->id));
        $this->assertFalse($ids->contains($hidden->id));
    }

    public function test_bot_match_ignores_agents_articles(): void
    {
        $this->agentsArticle(['keywords' => ['refund'], 'language' => 'ms']);

        $this->assertNull(app(KbMatcher::class)->match('refund please', 'ms'));

        $customer = KbArticle::factory()->create(['keywords' => ['refund'], 'language' => 'ms']);

        $this->assertSame($customer->id, app(KbMatcher::class)->match('refund please', 'ms')->id);
    }

    public function test_agent_kb_search_and_suggestions_include_agents_articles(): void
    {
        $inbox = Inbox::factory()->create();
        $customer = KbArticle::factory()->create(['question' => 'Customer refund?', 'keywords' => ['refund']]);
        $agents = $this->agentsArticle(['question' => 'Internal refund?', 'keywords' => ['refund']]);
        [$conversation] = $this->agentConversation($inbox);
        $conversation->messages()->create([
            'sender_type' => 'visitor',
            'body' => 'I want a refund',
        ]);

        $list = collect($this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/kb/articles")->assertOk()->json('data'));
        $this->assertEqualsCanonicalizing([$customer->id, $agents->id], $list->pluck('id')->all());
        $this->assertSame('agents', $list->firstWhere('id', $agents->id)['audience']);
        $this->assertSame('customer', $list->firstWhere('id', $customer->id)['audience']);

        $suggested = collect($this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/kb/suggestions")->assertOk()->json('data'))->pluck('id');
        $this->assertTrue($suggested->contains($agents->id));

        $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/kb/articles/{$agents->id}/used")->assertNoContent();
        $this->assertSame(1, $agents->fresh()->usage_count);
    }

    public function test_chat_start_drops_viewed_ids_of_agents_articles(): void
    {
        $inbox = Inbox::factory()->create(['bot_enabled' => false]);
        $customer = KbArticle::factory()->create();
        $agents = $this->agentsArticle();

        $uuid = $this->postJson("/api/v1/public/inboxes/{$inbox->slug}/conversations", [
            'message' => 'hello',
            'meta' => ['page' => 'https://example.com/'],
            'viewed_kb_article_ids' => [$agents->id, $customer->id],
        ])->assertCreated()->json('data.uuid');

        $this->assertSame(
            [$customer->id],
            Conversation::where('uuid', $uuid)->firstOrFail()->viewedKbArticles()->pluck('kb_articles.id')->all(),
        );
    }

    public function test_public_document_download_404s_for_agents_article(): void
    {
        Storage::fake('local');
        $article = KbArticle::factory()->create();
        $group = KbArticleGroup::where('translation_group', $article->translation_group)->firstOrFail();
        $document = $group->documents()->create([
            'uuid' => (string) Str::uuid(),
            'version' => 1,
            'disk' => 'local',
            'path' => 'kb-documents/x/guide.pdf',
            'name' => 'guide.pdf',
            'mime_type' => 'application/pdf',
            'size' => 10,
        ]);

        Storage::disk('local')->put($document->path, 'pdf');

        $this->get("/api/v1/public/kb-documents/{$document->uuid}")->assertOk();

        $group->update(['audience' => 'agents']);

        $this->get("/api/v1/public/kb-documents/{$document->uuid}")->assertNotFound();
    }

    public function test_admin_create_requires_valid_audience(): void
    {
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'admin')->first())->create());
        $payload = ['translations' => ['en' => ['question' => 'Q?', 'answer' => 'A']]];

        $this->postJson('/api/v1/admin/kb/articles', $payload)->assertUnprocessable()->assertJsonValidationErrors('audience');
        $this->postJson('/api/v1/admin/kb/articles', $payload + ['audience' => 'staff'])->assertUnprocessable()->assertJsonValidationErrors('audience');
        $this->postJson('/api/v1/admin/kb/articles', $payload + ['audience' => 'agents'])
            ->assertCreated()->assertJsonPath('data.audience', 'agents');

        $group = KbArticleGroup::firstOrFail()->translation_group;
        $this->putJson("/api/v1/admin/kb/articles/{$group}", $payload + ['audience' => 'customer'])
            ->assertOk()->assertJsonPath('data.audience', 'customer');
        $this->putJson("/api/v1/admin/kb/articles/{$group}", $payload + ['audience' => 'bogus'])
            ->assertJsonValidationErrors('audience');
        $this->putJson("/api/v1/admin/kb/articles/{$group}", $payload)
            ->assertOk()->assertJsonPath('data.audience', 'customer');
    }

    public function test_admin_list_filters_by_audience(): void
    {
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'admin')->first())->create());
        $customer = KbArticle::factory()->create();
        $agents = $this->agentsArticle();

        $ids = fn (string $audience) => collect($this->getJson("/api/v1/admin/kb/articles?audience={$audience}")->assertOk()->json('data'))
            ->pluck('translation_group')->all();

        $this->assertSame([$agents->translation_group], $ids('agents'));
        $this->assertSame([$customer->translation_group], $ids('customer'));
        $this->getJson('/api/v1/admin/kb/articles?audience=nope')->assertJsonValidationErrors('audience');
    }
}
