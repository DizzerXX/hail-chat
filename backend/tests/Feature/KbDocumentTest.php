<?php

namespace Tests\Feature;

use App\Contracts\VirusScanner;
use App\Enums\KbArticleStatus;
use App\Enums\WebhookEvent;
use App\Models\KbArticle;
use App\Models\KbDocument;
use App\Models\KbArticleGroup;
use App\Models\Inbox;
use App\Models\Role;
use App\Models\User;
use App\Models\Webhook;
use App\Models\WebhookDelivery;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KbDocumentTest extends TestCase
{
    use RefreshDatabase;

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

    private function group(KbArticleStatus $status = KbArticleStatus::Approved): KbArticleGroup
    {
        $group = KbArticleGroup::factory()->create();
        KbArticle::factory()->create(['translation_group' => $group->translation_group, 'language' => 'en', 'status' => $status]);

        return $group;
    }

    private function upload(KbArticleGroup $group, string $name = 'guide.pdf')
    {
        return $this->postJson("/api/v1/admin/kb/articles/{$group->translation_group}/document", [
            'file' => UploadedFile::fake()->create($name, 20, 'application/pdf'),
        ]);
    }

    private function scanner(?string $signature): void
    {
        config(['attachments.av.enabled' => true]);
        $this->app->instance(VirusScanner::class, new class ($signature) implements VirusScanner {
            public function __construct(private ?string $signature)
            {
            }

            public function scan(string $path): ?string
            {
                return $this->signature;
            }
        });
    }

    public function test_upload_creates_incrementing_versions(): void
    {
        $admin = $this->admin();
        $group = $this->group();

        $this->upload($group, 'one.pdf')->assertCreated()->assertJsonPath('data.version', 1)->assertJsonPath('data.name', 'one.pdf');
        $this->upload($group, 'two.pdf')->assertCreated()->assertJsonPath('data.version', 2);

        $this->assertSame([2, 1], KbDocument::orderByDesc('version')->pluck('version')->all());
        $first = KbDocument::where('version', 1)->first();
        $this->assertSame($admin->id, $first->uploaded_by);
        $this->assertSame("kb-documents/{$group->translation_group}/{$first->uuid}.pdf", $first->path);
        Storage::disk('local')->assertExists($first->path);

        $this->getJson("/api/v1/admin/kb/articles/{$group->translation_group}/documents")
            ->assertOk()
            ->assertJsonPath('data.0.version', 2)
            ->assertJsonPath('data.1.version', 1);
    }

    public function test_failed_storage_write_returns_500_and_creates_no_row(): void
    {
        $this->admin();
        $group = $this->group();
        // The target directory exists but is read-only, so the file write fails.
        Storage::disk('local')->makeDirectory("kb-documents/{$group->translation_group}");
        $root = Storage::disk('local')->path("kb-documents/{$group->translation_group}");
        chmod($root, 0555);

        try {
            $this->upload($group)
                ->assertStatus(500)
                ->assertJsonPath('message', 'Could not store the file.');
        } finally {
            chmod($root, 0755);
        }

        $this->assertDatabaseCount('kb_documents', 0);
    }

    public function test_infected_upload_rejected(): void
    {
        $this->admin();
        $this->scanner('Eicar-Test-Signature');
        $group = $this->group();

        $this->upload($group)->assertUnprocessable()->assertJsonValidationErrors('file');
        $this->assertDatabaseCount('kb_documents', 0);
        $this->assertSame([], Storage::disk('local')->allFiles());
    }

    public function test_disallowed_type_and_oversize_rejected(): void
    {
        $this->admin();
        $group = $this->group();

        $this->postJson("/api/v1/admin/kb/articles/{$group->translation_group}/document", [
            'file' => UploadedFile::fake()->create('run.exe', 5, 'application/x-msdownload'),
        ])->assertUnprocessable()->assertJsonValidationErrors('file');

        config(['attachments.max_kb' => 10]);
        $this->upload($group)->assertUnprocessable()->assertJsonValidationErrors('file');
    }

    public function test_upload_requires_kb_manage_permission_and_existing_group(): void
    {
        $group = $this->group();
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'agent')->first())->create());
        $this->upload($group)->assertForbidden();

        $this->admin();
        $this->postJson('/api/v1/admin/kb/articles/'.fake()->uuid().'/document', [
            'file' => UploadedFile::fake()->create('a.pdf', 5, 'application/pdf'),
        ])->assertNotFound();
    }

    public function test_deleting_current_version_promotes_previous_and_removes_file(): void
    {
        $this->admin();
        $group = $this->group();
        $this->upload($group, 'one.pdf');
        $this->upload($group, 'two.pdf');
        $v2 = KbDocument::where('version', 2)->first();

        $this->deleteJson("/api/v1/admin/kb/articles/{$group->translation_group}/documents/{$v2->id}")->assertNoContent();

        Storage::disk('local')->assertMissing($v2->path);
        $this->assertSame(1, $group->fresh()->currentDocument->version);

        // The next upload takes max + 1 of what remains.
        $this->upload($group, 'three.pdf')->assertJsonPath('data.version', 2);
    }

    public function test_cannot_delete_a_document_of_another_group(): void
    {
        $this->admin();
        $a = $this->group();
        $b = $this->group();
        $this->upload($a);
        $doc = KbDocument::first();

        $this->deleteJson("/api/v1/admin/kb/articles/{$b->translation_group}/documents/{$doc->id}")->assertNotFound();
        $this->assertDatabaseCount('kb_documents', 1);
    }

    public function test_deleting_the_kb_article_group_removes_document_files(): void
    {
        $this->admin();
        $group = $this->group();
        $this->upload($group, 'one.pdf');
        $this->upload($group, 'two.pdf');
        $paths = KbDocument::pluck('path')->all();
        $this->assertCount(2, $paths);

        $this->deleteJson("/api/v1/admin/kb/articles/{$group->translation_group}")->assertNoContent();

        foreach ($paths as $path) {
            Storage::disk('local')->assertMissing($path);
        }
        $this->assertDatabaseCount('kb_documents', 0);
    }

    public function test_public_download_serves_only_current_version_of_approved_group(): void
    {
        $this->admin();
        $group = $this->group();
        $this->upload($group, 'one.pdf');
        $this->upload($group, 'two.pdf');
        $old = KbDocument::where('version', 1)->first();
        $current = KbDocument::where('version', 2)->first();

        $this->get("/api/v1/public/kb-documents/{$old->uuid}")->assertNotFound();

        $response = $this->get("/api/v1/public/kb-documents/{$current->uuid}")->assertOk();
        $this->assertStringStartsWith('attachment', $response->headers->get('Content-Disposition'));
        $this->assertStringContainsString('two.pdf', $response->headers->get('Content-Disposition'));
        $this->assertSame('nosniff', $response->headers->get('X-Content-Type-Options'));

        // Unapproved group: 404 even for the current version.
        KbArticle::where('translation_group', $group->translation_group)->update(['status' => KbArticleStatus::Draft->value]);
        $this->get("/api/v1/public/kb-documents/{$current->uuid}")->assertNotFound();

        // Missing file on disk: 404, not 500.
        KbArticle::where('translation_group', $group->translation_group)->update(['status' => KbArticleStatus::Approved->value]);
        Storage::disk('local')->delete($current->path);
        $this->get("/api/v1/public/kb-documents/{$current->uuid}")->assertNotFound();
    }

    public function test_download_filename_cannot_inject_headers(): void
    {
        $this->admin();
        $group = $this->group();
        $this->upload($group, "we\"ird\r\nX-Evil: 1/..\\name.pdf");
        $doc = KbDocument::sole();

        // The path never uses the client name.
        $this->assertSame("kb-documents/{$group->translation_group}/{$doc->uuid}.pdf", $doc->path);

        $response = $this->get("/api/v1/public/kb-documents/{$doc->uuid}")->assertOk();
        $disposition = (string) $response->headers->get('Content-Disposition');
        $this->assertStringStartsWith('attachment', $disposition);
        $this->assertDoesNotMatchRegularExpression('/[\r\n]/', $disposition);
        $this->assertNull($response->headers->get('X-Evil'));
    }

    public function test_download_fires_webhook(): void
    {
        Http::fake(['sink.test/*' => Http::response(['ok' => true])]);
        Webhook::factory()->create([
            'url' => 'https://sink.test/hooks',
            'events' => [WebhookEvent::KbDocumentDownloaded->value],
        ]);
        $this->admin();
        $group = $this->group();
        $this->upload($group, 'guide.pdf');
        $doc = KbDocument::sole();

        $this->get("/api/v1/public/kb-documents/{$doc->uuid}")->assertOk();

        $delivery = WebhookDelivery::sole();
        $this->assertSame('kb.document_downloaded', $delivery->event);
        $this->assertEquals([
            'document' => $doc->uuid,
            'version' => 1,
            'kb_article_group' => $group->slug,
            'name' => 'guide.pdf',
        ], $delivery->payload['data']);
    }

    private function downloadable(): KbDocument
    {
        Http::fake(['sink.test/*' => Http::response(['ok' => true])]);
        Webhook::factory()->create([
            'url' => 'https://sink.test/hooks',
            'events' => [WebhookEvent::KbDocumentDownloaded->value],
        ]);
        $this->admin();
        $this->upload($this->group(), 'guide.pdf');

        return KbDocument::sole();
    }

    public function test_head_serves_headers_and_sends_no_webhook(): void
    {
        $doc = $this->downloadable();

        $response = $this->call('HEAD', "/api/v1/public/kb-documents/{$doc->uuid}")->assertOk();

        $this->assertStringStartsWith('attachment', (string) $response->headers->get('Content-Disposition'));
        $this->assertDatabaseCount('webhook_deliveries', 0);
    }

    public function test_repeat_downloads_from_one_ip_send_one_webhook(): void
    {
        Cache::flush();
        $doc = $this->downloadable();

        $this->get("/api/v1/public/kb-documents/{$doc->uuid}")->assertOk();
        $this->get("/api/v1/public/kb-documents/{$doc->uuid}")->assertOk();

        $this->assertDatabaseCount('webhook_deliveries', 1);

        // A different client still counts.
        $this->call('GET', "/api/v1/public/kb-documents/{$doc->uuid}", [], [], [], ['REMOTE_ADDR' => '203.0.113.9'])->assertOk();
        $this->assertDatabaseCount('webhook_deliveries', 2);
    }

    public function test_download_route_is_throttled_per_ip(): void
    {
        Cache::flush();
        $this->admin();
        $this->upload($this->group(), 'guide.pdf');
        $doc = KbDocument::sole();

        foreach (range(1, 30) as $i) {
            $this->get("/api/v1/public/kb-documents/{$doc->uuid}")->assertOk();
        }

        $this->get("/api/v1/public/kb-documents/{$doc->uuid}")->assertStatus(429);
    }

    public function test_failed_download_does_not_fire_webhook(): void
    {
        Http::fake();
        Webhook::factory()->create(['events' => [WebhookEvent::KbDocumentDownloaded->value]]);
        $this->admin();
        $group = $this->group(KbArticleStatus::Draft);
        $this->upload($group);

        $this->get('/api/v1/public/kb-documents/'.KbDocument::sole()->uuid)->assertNotFound();
        $this->assertDatabaseCount('webhook_deliveries', 0);
    }

    public function test_public_kb_article_includes_current_document(): void
    {
        $this->admin();
        $inbox = Inbox::factory()->create();
        $group = $this->group();
        $plain = $this->group();
        $this->upload($group, 'one.pdf');
        $this->upload($group, 'two.pdf');
        $current = KbDocument::where('version', 2)->first();

        $rows = collect($this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles?language=en")->assertOk()->json('data'));

        $withDoc = $rows->firstWhere('slug', $group->slug);
        $this->assertSame(['uuid' => $current->uuid, 'name' => 'two.pdf', 'size' => $current->size], $withDoc['document']);
        $this->assertNull($rows->firstWhere('slug', $plain->slug)['document']);
    }

    public function test_kb_article_collections_do_not_n_plus_one_on_documents(): void
    {
        $this->admin();
        $inbox = Inbox::factory()->create();
        foreach (range(1, 4) as $i) {
            $this->upload($this->group());
        }

        \DB::enableQueryLog();
        $this->getJson("/api/v1/public/inboxes/{$inbox->slug}/kb-articles?language=en")->assertOk();
        $docQueries = collect(\DB::getQueryLog())->filter(fn ($q) => str_contains($q['query'], 'kb_documents'))->count();
        \DB::disableQueryLog();

        $this->assertLessThanOrEqual(1, $docQueries);
    }

    public function test_malformed_ids_are_404_not_500(): void
    {
        $this->get('/api/v1/public/kb-documents/not-a-uuid')->assertNotFound();

        $this->admin();
        $group = $this->group();
        $this->getJson('/api/v1/admin/kb/articles/not-a-uuid/documents')->assertNotFound();
        $this->postJson('/api/v1/admin/kb/articles/not-a-uuid/document', [
            'file' => UploadedFile::fake()->create('a.pdf', 5, 'application/pdf'),
        ])->assertNotFound();
        $this->deleteJson("/api/v1/admin/kb/articles/{$group->translation_group}/documents/abc")->assertNotFound();
        $this->deleteJson('/api/v1/admin/kb/articles/not-a-uuid/documents/1')->assertNotFound();
    }
}
