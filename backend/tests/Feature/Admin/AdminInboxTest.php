<?php

namespace Tests\Feature\Admin;

use App\Models\Conversation;
use App\Models\KbArticleGroup;
use App\Models\Inbox;
use App\Models\Role;
use App\Models\Team;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminInboxTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
        Sanctum::actingAs(User::factory()->for(Role::where('name', 'admin')->first())->create());
    }

    public function test_crud_lifecycle(): void
    {
        $team = Team::factory()->create();
        $created = $this->postJson('/api/v1/admin/inboxes', [
            'name' => 'Website',
            'slug' => 'website',
            'channel_type' => 'standalone',
            'team_ids' => [$team->id],
            'bot_enabled' => true,
            'channel_config' => ['bot' => ['escalate_on_miss' => false]],
        ])->assertCreated()->json('data');

        $this->assertSame('website', $created['slug']);
        $this->assertFalse($created['channel_config']['bot']['escalate_on_miss']);

        $this->getJson('/api/v1/admin/inboxes')
            ->assertOk()
            ->assertJsonCount(1, 'data');

        $this->putJson("/api/v1/admin/inboxes/{$created['id']}", [
            'name' => 'Website MY',
            'slug' => 'website',
            'channel_type' => 'mitel_openmedia',
            'team_ids' => [$team->id],
            'channel_config' => ['mitel' => ['queue' => 'OpenMediaQ']],
        ])->assertOk()
            ->assertJsonPath('data.name', 'Website MY')
            ->assertJsonPath('data.channel_type', 'mitel_openmedia')
            ->assertJsonPath('data.channel_config.mitel.queue', 'OpenMediaQ');

        $this->deleteJson("/api/v1/admin/inboxes/{$created['id']}")->assertNoContent();
        $this->assertDatabaseCount('inboxes', 0);
    }

    public function test_cms_url_is_stored_and_must_be_a_valid_url(): void
    {
        $team = Team::factory()->create();
        $this->postJson('/api/v1/admin/inboxes', [
            'name' => 'Website',
            'slug' => 'website',
            'channel_type' => 'standalone',
            'team_ids' => [$team->id],
            'channel_config' => ['cms_url' => 'not-a-url'],
        ])->assertUnprocessable()->assertJsonValidationErrors('channel_config.cms_url');

        $this->postJson('/api/v1/admin/inboxes', [
            'name' => 'Website',
            'slug' => 'website',
            'channel_type' => 'standalone',
            'team_ids' => [$team->id],
            'channel_config' => ['cms_url' => 'https://cms.telediant.com.my/tickets/new'],
        ])->assertCreated()
            ->assertJsonPath('data.channel_config.cms_url', 'https://cms.telediant.com.my/tickets/new');
    }

    public function test_duplicate_slug_is_rejected(): void
    {
        $team = Team::factory()->create();
        Inbox::factory()->create(['slug' => 'website']);

        $this->postJson('/api/v1/admin/inboxes', [
            'name' => 'Duplicate slug inbox',
            'slug' => 'website',
            'channel_type' => 'standalone',
            'team_ids' => [$team->id],
        ])->assertUnprocessable()->assertJsonValidationErrors('slug');
    }

    public function test_inbox_with_scoped_kb_articles_cannot_be_deleted(): void
    {
        $inbox = Inbox::factory()->create();
        $group = KbArticleGroup::factory()->create(['inbox_id' => $inbox->id]);

        $this->deleteJson("/api/v1/admin/inboxes/{$inbox->id}")
            ->assertStatus(409)
            ->assertJsonPath('message', 'This inbox has articles scoped to it; move or delete them first.');

        $this->assertDatabaseHas('inboxes', ['id' => $inbox->id]);
        $this->assertDatabaseHas('kb_article_groups', ['id' => $group->id, 'inbox_id' => $inbox->id]);
    }

    public function test_inbox_with_conversations_cannot_be_deleted(): void
    {
        $inbox = Inbox::factory()->create();
        Conversation::factory()->for($inbox)->create();

        $this->deleteJson("/api/v1/admin/inboxes/{$inbox->id}")->assertStatus(409);
        $this->assertDatabaseHas('inboxes', ['id' => $inbox->id]);
    }

    public function test_mitel_queue_listing_requires_configuration(): void
    {
        $this->getJson('/api/v1/admin/mitel/queues')->assertStatus(503);
    }
}
