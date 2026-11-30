<?php

namespace Tests\Feature;

use App\Enums\WebhookEvent;
use App\Models\AuditLog;
use App\Models\Inbox;
use App\Models\KbAccessKey;
use App\Models\KbArticle;
use App\Models\KbArticleGroup;
use App\Models\KbDocument;
use App\Models\Role;
use App\Models\User;
use App\Models\Webhook;
use App\Models\WebhookDelivery;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KbAccessKeyTest extends TestCase
{
    use RefreshDatabase;

    private const ORIGIN = 'https://crm.example.com';

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->seed(RolePermissionSeeder::class);
    }

    private function admin(): User
    {
        return tap(User::factory()->for(Role::where('name', 'admin')->first())->create(), fn ($u) => Sanctum::actingAs($u));
    }

    /** @return array{0: KbAccessKey, 1: string} */
    private function makeKey(array $attributes = []): array
    {
        $plain = 'kbk_'.Str::random(40);
        $key = KbAccessKey::create($attributes + [
            'name' => 'CRM',
            'key_prefix' => substr($plain, 0, 8),
            'key_hash' => hash('sha256', $plain),
            'allowed_origins' => [self::ORIGIN],
        ]);

        return [$key, $plain];
    }

    private function agentsArticle(): KbArticle
    {
        $article = KbArticle::factory()->create();
        KbArticleGroup::where('translation_group', $article->translation_group)->update(['audience' => 'agents']);

        return $article;
    }

    private function listIds(Inbox $inbox, array $headers = []): array
    {
        return collect($this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles?language=ms", $headers)
            ->assertOk()->json('data'))->pluck('id')->all();
    }

    private function agentsDocument(): KbDocument
    {
        $article = $this->agentsArticle();
        $group = KbArticleGroup::where('translation_group', $article->translation_group)->firstOrFail();
        $document = $group->documents()->create([
            'uuid' => (string) Str::uuid(),
            'version' => 1,
            'disk' => 'local',
            'path' => 'kb-documents/x/guide.pdf',
            'name' => 'guide.pdf',
            'mime_type' => 'application/pdf',
            'size' => 3,
        ]);
        Storage::disk('local')->put($document->path, 'pdf');

        return $document;
    }

    public function test_create_returns_the_plain_key_once_and_stores_only_the_hash(): void
    {
        $admin = $this->admin();

        $response = $this->postJson('/api/v1/admin/kb/access-keys', [
            'name' => 'Main CRM',
            'allowed_origins' => ['HTTPS://CRM.Example.com/', 'http://localhost:8080'],
        ])->assertCreated();

        $plain = $response->json('data.key');
        $this->assertMatchesRegularExpression('/^kbk_[A-Za-z0-9]{40}$/', $plain);
        $this->assertSame(substr($plain, 0, 8), $response->json('data.key_prefix'));
        $this->assertSame(['https://crm.example.com', 'http://localhost:8080'], $response->json('data.allowed_origins'));
        $this->assertArrayNotHasKey('key_hash', $response->json('data'));

        $row = KbAccessKey::sole();
        $this->assertSame(hash('sha256', $plain), $row->key_hash);
        $this->assertSame($admin->id, $row->created_by);
        $this->assertStringNotContainsString($plain, json_encode($row->getAttributes()));
        $this->assertStringNotContainsString($plain, AuditLog::all()->toJson());
    }

    public function test_create_rejects_bad_origins(): void
    {
        $this->admin();

        foreach (['https://crm.example.com/path', 'ftp://crm.example.com', 'https://a.com?x=1', 'https://a.com#f', 'not a url'] as $bad) {
            $this->postJson('/api/v1/admin/kb/access-keys', ['name' => 'K', 'allowed_origins' => [$bad]])
                ->assertUnprocessable();
        }
        $this->postJson('/api/v1/admin/kb/access-keys', ['name' => 'K', 'allowed_origins' => []])->assertUnprocessable();
        $this->assertSame(0, KbAccessKey::count());
    }

    public function test_list_never_exposes_key_or_hash(): void
    {
        $this->admin();
        [$key, $plain] = $this->makeKey();

        $response = $this->getJson('/api/v1/admin/kb/access-keys')->assertOk();

        $this->assertSame($key->id, $response->json('data.0.id'));
        $this->assertSame(substr($plain, 0, 8), $response->json('data.0.key_prefix'));
        $this->assertArrayNotHasKey('key', $response->json('data.0'));
        $this->assertArrayNotHasKey('key_hash', $response->json('data.0'));
        $this->assertStringNotContainsString($plain, $response->getContent());
        $this->assertStringNotContainsString($key->key_hash, $response->getContent());
    }

    public function test_agent_role_cannot_manage_keys(): void
    {
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'agent')->first())->create());

        $this->getJson('/api/v1/admin/kb/access-keys')->assertForbidden();
    }

    public function test_revoke_sets_revoked_at(): void
    {
        $this->admin();
        [$key] = $this->makeKey();

        $this->deleteJson("/api/v1/admin/kb/access-keys/{$key->id}")->assertNoContent();

        $this->assertNotNull($key->fresh()->revoked_at);
        $this->assertNotNull($this->getJson('/api/v1/admin/kb/access-keys')->json('data.0.revoked_at'));
    }

    public function test_valid_key_and_origin_returns_agents_articles(): void
    {
        $inbox = Inbox::factory()->create();
        $customer = KbArticle::factory()->create();
        $agents = $this->agentsArticle();
        [$key, $plain] = $this->makeKey();

        $ids = $this->listIds($inbox, ['X-KB-Key' => $plain, 'Origin' => 'https://CRM.example.com']);

        $this->assertEqualsCanonicalizing([$customer->id, $agents->id], $ids);
        $this->assertNotNull($key->fresh()->last_used_at);
    }

    public function test_last_used_at_is_written_at_most_once_a_minute(): void
    {
        $inbox = Inbox::factory()->create();
        [$key, $plain] = $this->makeKey();
        $headers = ['X-KB-Key' => $plain, 'Origin' => self::ORIGIN];

        $this->listIds($inbox, $headers);
        $first = $key->fresh()->last_used_at;

        $this->travel(30)->seconds();
        $this->listIds($inbox, $headers);
        $this->assertTrue($first->equalTo($key->fresh()->last_used_at));

        $this->travel(61)->seconds();
        $this->listIds($inbox, $headers);
        $this->assertTrue($key->fresh()->last_used_at->greaterThan($first));
    }

    public function test_no_key_returns_customer_articles_only(): void
    {
        $inbox = Inbox::factory()->create();
        $customer = KbArticle::factory()->create();
        $this->agentsArticle();

        $this->assertSame([$customer->id], $this->listIds($inbox, ['Origin' => self::ORIGIN]));
    }

    public function test_revoked_key_401(): void
    {
        $inbox = Inbox::factory()->create();
        $this->agentsArticle();
        [, $plain] = $this->makeKey(['revoked_at' => now()]);

        $this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles", ['X-KB-Key' => $plain, 'Origin' => self::ORIGIN])
            ->assertUnauthorized();
    }

    public function test_wrong_origin_401(): void
    {
        $inbox = Inbox::factory()->create();
        $this->agentsArticle();
        [, $plain] = $this->makeKey();

        $this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles", ['X-KB-Key' => $plain, 'Origin' => 'https://evil.example.com'])
            ->assertUnauthorized()
            ->assertJsonPath('message', 'Invalid knowledge base key.');
    }

    public function test_missing_origin_header_401(): void
    {
        $inbox = Inbox::factory()->create();
        [, $plain] = $this->makeKey();

        $this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles", ['X-KB-Key' => $plain])
            ->assertUnauthorized();
    }

    public function test_unknown_key_with_valid_prefix_401(): void
    {
        $inbox = Inbox::factory()->create();
        [, $plain] = $this->makeKey();
        $forged = substr($plain, 0, 8).Str::random(36);

        $this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles", ['X-KB-Key' => $forged, 'Origin' => self::ORIGIN])
            ->assertUnauthorized();
    }

    public function test_keyed_document_download_of_agents_article_works_and_fires_no_webhook(): void
    {
        Http::fake(['sink.test/*' => Http::response(['ok' => true])]);
        Webhook::factory()->create([
            'url' => 'https://sink.test/hooks',
            'events' => [WebhookEvent::KbDocumentDownloaded->value],
        ]);
        $document = $this->agentsDocument();
        [, $plain] = $this->makeKey();

        $this->get("/api/v1/public/kb-documents/{$document->uuid}", ['X-KB-Key' => $plain, 'Origin' => self::ORIGIN])
            ->assertOk();

        $this->assertSame(0, WebhookDelivery::count());
    }

    public function test_keyed_download_with_bad_origin_401(): void
    {
        $document = $this->agentsDocument();
        [, $plain] = $this->makeKey();

        $this->get("/api/v1/public/kb-documents/{$document->uuid}", ['X-KB-Key' => $plain, 'Origin' => 'https://evil.example.com'])
            ->assertUnauthorized();
    }

    public function test_unkeyed_download_of_agents_article_404(): void
    {
        $document = $this->agentsDocument();

        $this->get("/api/v1/public/kb-documents/{$document->uuid}")->assertNotFound();
    }

    public function test_preflight_options_allows_the_x_kb_key_header(): void
    {
        $inbox = Inbox::factory()->create();

        $response = $this->call('OPTIONS', "/api/v1/public/inboxes/{$inbox->slug}/kb-articles", [], [], [], [
            'HTTP_ORIGIN' => self::ORIGIN,
            'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'GET',
            'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'x-kb-key',
        ]);

        $this->assertContains($response->getStatusCode(), [200, 204]);
        $allowed = strtolower((string) $response->headers->get('Access-Control-Allow-Headers'));
        $this->assertTrue($allowed === '*' || str_contains($allowed, 'x-kb-key'), "Allow-Headers was: {$allowed}");
        $this->assertNotNull($response->headers->get('Access-Control-Allow-Origin'));
    }
}
