<?php

namespace Tests\Feature;

use App\Enums\KbAudience;
use App\Enums\WebhookEvent;
use App\Models\Agent;
use App\Models\Conversation;
use App\Models\Inbox;
use App\Models\KbArticle;
use App\Models\KbDocument;
use App\Models\Role;
use App\Models\User;
use App\Models\Webhook;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AgentKbDocumentPreviewTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->seed(RolePermissionSeeder::class);
    }

    private function makeAgent(): Agent
    {
        $user = User::factory()->for(Role::where('name', 'agent')->firstOrFail())->create();

        return Agent::factory()->for($user)->create();
    }

    private function conversationFor(Agent $agent): Conversation
    {
        return Conversation::factory()->active()->create([
            'assigned_agent_id' => $agent->id,
            'inbox_id' => Inbox::factory()->create()->id,
            'language' => 'ms',
        ]);
    }

    private function withDocument(KbArticle $article, int $version = 1): KbDocument
    {
        $path = "kb-documents/{$article->translation_group}/".Str::uuid().'.docx';
        Storage::disk('local')->put($path, "DOC-V{$version}");

        return KbDocument::create([
            'uuid' => (string) Str::uuid(),
            'kb_article_group_id' => $article->group->id,
            'version' => $version,
            'disk' => 'local',
            'path' => $path,
            'name' => 'guide.docx',
            'mime_type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'size' => 8,
        ]);
    }

    private function url(Conversation $conversation, KbDocument $document): string
    {
        return "/api/v1/agent/conversations/{$conversation->uuid}/kb/documents/{$document->uuid}";
    }

    public function test_agent_preview_streams_document_without_webhook(): void
    {
        Http::fake();
        Webhook::factory()->create(['events' => [WebhookEvent::KbDocumentDownloaded->value]]);
        $article = KbArticle::factory()->create();
        $article->group->update(['audience' => KbAudience::Agents->value]);
        $document = $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $response = $this->get($this->url($conversation, $document))->assertOk();

        $this->assertSame('DOC-V1', $response->streamedContent());
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('attachment', $response->headers->get('Content-Disposition'));
        $this->assertStringContainsString('guide.docx', $response->headers->get('Content-Disposition'));
        $this->assertDatabaseCount('webhook_deliveries', 0);
    }

    public function test_agent_preview_is_not_throttled_by_the_download_limiter(): void
    {
        $article = KbArticle::factory()->create();
        $document = $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        foreach (range(1, 31) as $i) {
            $this->get($this->url($conversation, $document))->assertOk();
        }
    }

    public function test_agent_preview_404_for_another_inboxs_scoped_article(): void
    {
        $article = KbArticle::factory()->create();
        $article->group->update(['inbox_id' => Inbox::factory()->create()->id]);
        $document = $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->get($this->url($conversation, $document))->assertNotFound();
    }

    public function test_agent_preview_404_for_an_old_version(): void
    {
        $article = KbArticle::factory()->create();
        $old = $this->withDocument($article, 1);
        $this->withDocument($article, 2);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->get($this->url($conversation, $old))->assertNotFound();
    }

    public function test_agent_preview_404_for_an_unapproved_article(): void
    {
        $article = KbArticle::factory()->create();
        $document = $this->withDocument($article);
        KbArticle::where('translation_group', $article->translation_group)->update(['status' => 'draft']);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->get($this->url($conversation, $document))->assertNotFound();
    }

    public function test_agent_preview_403_when_another_agent_owns_the_conversation(): void
    {
        $article = KbArticle::factory()->create();
        $document = $this->withDocument($article);
        $conversation = $this->conversationFor($this->makeAgent());
        Sanctum::actingAs($this->makeAgent()->user);

        $this->get($this->url($conversation, $document))->assertForbidden();
    }

    public function test_agent_preview_requires_login(): void
    {
        $article = KbArticle::factory()->create();
        $document = $this->withDocument($article);
        $conversation = $this->conversationFor($this->makeAgent());

        $this->getJson($this->url($conversation, $document))->assertUnauthorized();
    }
}
