<?php

namespace Tests\Feature;

use App\Models\Agent;
use App\Models\Conversation;
use App\Models\Inbox;
use App\Models\KbArticle;
use App\Models\KbDocument;
use App\Models\Permission;
use App\Models\Role;
use App\Models\Team;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KbSendDocumentTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->seed(RolePermissionSeeder::class);
    }

    private function makeAgent(string $role = 'agent'): Agent
    {
        $user = User::factory()->for(Role::where('name', $role)->firstOrFail())->create();

        return Agent::factory()->for($user)->create();
    }

    private function conversationFor(Agent $agent, ?Inbox $inbox = null): Conversation
    {
        return Conversation::factory()->active()->create([
            'assigned_agent_id' => $agent->id,
            'inbox_id' => ($inbox ?? Inbox::factory()->create())->id,
            'language' => 'ms',
        ]);
    }

    private function withDocument(KbArticle $article, string $name = 'guide.docx', string $mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'): KbDocument
    {
        $path = "kb-documents/{$article->translation_group}/".Str::uuid().'.'.pathinfo($name, PATHINFO_EXTENSION);
        Storage::disk('local')->put($path, 'DOC-BYTES');

        return KbDocument::create([
            'uuid' => (string) Str::uuid(),
            'kb_article_group_id' => $article->group->id,
            'version' => 1,
            'disk' => 'local',
            'path' => $path,
            'name' => $name,
            'mime_type' => $mime,
            'size' => 9,
        ]);
    }

    private function url(Conversation $conversation, KbArticle $article): string
    {
        return "/api/v1/agent/conversations/{$conversation->uuid}/kb/articles/{$article->id}/send-document";
    }

    public function test_sends_a_copy_as_an_agent_message_attachment(): void
    {
        $article = KbArticle::factory()->create();
        $document = $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $response = $this->postJson($this->url($conversation, $article))->assertCreated()
            ->assertJsonPath('data.sender_type', 'agent')
            ->assertJsonPath('data.body', '')
            ->assertJsonPath('data.attachments.0.name', 'guide.docx')
            ->assertJsonPath('data.attachments.0.is_image', false);

        $attachment = $conversation->messages()->first()->attachments()->first();
        $this->assertNotSame($document->path, $attachment->path);
        $this->assertStringStartsWith("attachments/{$conversation->uuid}/", $attachment->path);
        $this->assertStringEndsWith('.docx', $attachment->path);
        $this->assertSame($document->size, $attachment->size);
        $this->assertSame($document->mime_type, $attachment->mime_type);
        Storage::disk('local')->assertExists($attachment->path);
        $this->assertSame('DOC-BYTES', Storage::disk('local')->get($attachment->path));

        // Deleting the KB document must not touch the chat copy.
        Storage::disk('local')->delete($document->path);
        $document->delete();
        $this->get("/api/v1/public/attachments/{$attachment->uuid}")->assertOk();
        $this->assertNotNull($response->json('data.id'));
    }

    public function test_increments_usage_count(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->postJson($this->url($conversation, $article))->assertCreated();

        $this->assertSame(1, $article->fresh()->usage_count);
    }

    public function test_404_when_the_article_has_no_document(): void
    {
        $article = KbArticle::factory()->create();
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->postJson($this->url($conversation, $article))->assertNotFound();
        $this->assertSame(0, $conversation->messages()->count());
    }

    public function test_404_when_the_article_is_not_visible_to_the_inbox(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article);
        $article->group->update(['inbox_id' => Inbox::factory()->create()->id]);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->postJson($this->url($conversation, $article))->assertNotFound();
    }

    public function test_409_on_a_closed_conversation(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = Conversation::factory()->closed()->create(['assigned_agent_id' => $me->id, 'language' => 'ms']);
        Sanctum::actingAs($me->user);

        $this->postJson($this->url($conversation, $article))->assertStatus(409);
        $this->assertSame(0, $article->fresh()->usage_count);
    }

    public function test_403_when_assigned_to_another_agent(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article);
        $owner = $this->makeAgent();
        $conversation = $this->conversationFor($owner);
        Sanctum::actingAs($this->makeAgent()->user);

        $this->postJson($this->url($conversation, $article))->assertForbidden();
        $this->assertSame(0, $article->fresh()->usage_count);
    }

    public function test_micc_assigned_agent_outside_inbox_teams_can_send(): void
    {
        $closed = Inbox::factory()->create();
        $closed->teams()->attach(Team::factory()->create());
        $article = KbArticle::factory()->create();
        $this->withDocument($article);

        $me = $this->makeAgent();
        $this->assertFalse($me->workableInboxIds()->contains($closed->id));
        $conversation = $this->conversationFor($me, $closed);
        Sanctum::actingAs($me->user);

        $this->postJson($this->url($conversation, $article))->assertCreated();
    }

    public function test_requires_kb_view(): void
    {
        $nobody = User::factory()->for(Role::create(['name' => 'nobody']))->create();
        $article = KbArticle::factory()->create();
        $conversation = Conversation::factory()->active()->create();
        Sanctum::actingAs($nobody);

        $this->postJson($this->url($conversation, $article))->assertForbidden();
    }

    public function test_requires_messages_send(): void
    {
        $role = Role::create(['name' => 'viewer-only']);
        $role->permissions()->attach(Permission::where('name', 'kb.view')->firstOrFail());
        $viewer = User::factory()->for($role)->create();
        $article = KbArticle::factory()->create();
        $conversation = Conversation::factory()->active()->create();
        Sanctum::actingAs($viewer);

        $this->assertTrue($viewer->hasPermission('kb.view'));
        $this->assertFalse($viewer->hasPermission('messages.send'));
        $this->postJson($this->url($conversation, $article))->assertForbidden();
    }

    public function test_docx_attachment_is_served_as_attachment_with_nosniff(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);
        $this->postJson($this->url($conversation, $article))->assertCreated();
        $attachment = $conversation->messages()->first()->attachments()->first();

        $response = $this->get("/api/v1/public/attachments/{$attachment->uuid}")->assertOk();
        $this->assertStringStartsWith('attachment;', $response->headers->get('Content-Disposition'));
        $this->assertStringContainsString('guide.docx', $response->headers->get('Content-Disposition'));
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
    }

    public function test_png_attachment_stays_inline(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article, 'pic.png', 'image/png');
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);
        $this->postJson($this->url($conversation, $article))->assertCreated();
        $attachment = $conversation->messages()->first()->attachments()->first();

        $response = $this->get("/api/v1/public/attachments/{$attachment->uuid}")->assertOk();
        $this->assertStringStartsWith('inline;', $response->headers->get('Content-Disposition'));
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
    }

    public function test_failed_copy_creates_no_message_or_attachment_and_keeps_usage_count(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);

        // A real local disk (throw=false, like the app's) whose target directory
        // exists but is read-only, so the file write fails and put() returns false.
        $root = sys_get_temp_dir().'/kbblock'.Str::uuid();
        $target = "{$root}/attachments/{$conversation->uuid}";
        mkdir($target, 0755, true);
        chmod($target, 0555);
        if (is_writable($target)) {
            chmod($target, 0755);
            rmdir($target);
            $this->markTestSkipped('Cannot make a read-only directory (running as root?).');
        }
        config(['filesystems.disks.broken' => ['driver' => 'local', 'root' => $root, 'throw' => false], 'attachments.disk' => 'broken']);
        Sanctum::actingAs($me->user);

        try {
            $this->postJson($this->url($conversation, $article))->assertStatus(500);
        } finally {
            @chmod($target, 0755);
            @rmdir($target);
            @rmdir(dirname($target));
            @rmdir($root);
        }

        $this->assertSame(0, $conversation->messages()->count());
        $this->assertSame(0, \App\Models\Attachment::count());
        $this->assertSame(0, $article->fresh()->usage_count);
    }

    public function test_pdf_attachment_stays_inline(): void
    {
        $article = KbArticle::factory()->create();
        $this->withDocument($article, 'doc.pdf', 'application/pdf');
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);
        $this->postJson($this->url($conversation, $article))->assertCreated();
        $attachment = $conversation->messages()->first()->attachments()->first();

        $response = $this->get("/api/v1/public/attachments/{$attachment->uuid}")->assertOk();
        $this->assertStringStartsWith('inline;', $response->headers->get('Content-Disposition'));
        $response->assertHeader('X-Content-Type-Options', 'nosniff');
    }
}
