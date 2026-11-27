<?php

namespace Tests\Feature;

use App\Enums\FaqStatus;
use App\Models\Agent;
use App\Models\Conversation;
use App\Models\Faq;
use App\Models\FaqGroup;
use App\Models\FaqQuery;
use App\Models\Inbox;
use App\Models\Message;
use App\Models\Role;
use App\Models\Team;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AgentKnowledgeBaseTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
    }

    private function makeAgent(string $role = 'agent', array $teams = []): Agent
    {
        $user = User::factory()->for(Role::where('name', $role)->firstOrFail())->create();
        $agent = Agent::factory()->for($user)->create();

        foreach ($teams as $team) {
            $agent->teams()->attach($team);
        }

        return $agent;
    }

    private function scope(Faq $faq, Inbox $inbox): Faq
    {
        FaqGroup::where('translation_group', $faq->translation_group)->update(['inbox_id' => $inbox->id]);

        return $faq;
    }

    public function test_search_returns_only_approved_scoped_faqs(): void
    {
        $inbox = Inbox::factory()->create();
        $other = Inbox::factory()->create();

        $open = Faq::factory()->create(['question' => 'Open refund?']);
        $scoped = $this->scope(Faq::factory()->create(['question' => 'Scoped refund?']), $inbox);
        $elsewhere = $this->scope(Faq::factory()->create(['question' => 'Other refund?']), $other);
        Faq::factory()->draft()->create(['question' => 'Draft refund?']);
        Faq::factory()->english()->create(['question' => 'English refund?']);
        Faq::factory()->create(['question' => 'Unrelated?', 'answer' => 'x', 'keywords' => ['y']]);

        Sanctum::actingAs($this->makeAgent()->user);

        $ids = fn (array $query) => collect($this->getJson('/api/v1/agent/faqs?'.http_build_query($query))
            ->assertOk()->json('data'))->pluck('id')->sort()->values()->all();

        $this->assertEqualsCanonicalizing([$open->id, $scoped->id], $ids(['inbox_id' => $inbox->id, 'search' => 'refund']));
        $this->assertSame([$open->id], $ids(['search' => 'REFUND']));
        $this->assertNotContains($elsewhere->id, $ids(['inbox_id' => $inbox->id]));
    }

    public function test_search_omitting_inbox_returns_unscoped_only_and_resource_shape(): void
    {
        $inbox = Inbox::factory()->create();
        $open = Faq::factory()->create();
        $this->scope(Faq::factory()->create(), $inbox);

        Sanctum::actingAs($this->makeAgent()->user);

        $this->getJson('/api/v1/agent/faqs')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.id', $open->id)
            ->assertJsonStructure(['data' => [['id', 'language', 'question', 'answer', 'slug', 'category']]]);
    }

    public function test_search_orders_by_usage_then_question_and_caps_at_fifty(): void
    {
        Faq::factory()->create(['question' => 'B low', 'usage_count' => 1]);
        Faq::factory()->create(['question' => 'A low', 'usage_count' => 1]);
        Faq::factory()->create(['question' => 'Z top', 'usage_count' => 9]);

        Sanctum::actingAs($this->makeAgent()->user);

        $this->getJson('/api/v1/agent/faqs')
            ->assertJsonPath('data.0.question', 'Z top')
            ->assertJsonPath('data.1.question', 'A low')
            ->assertJsonPath('data.2.question', 'B low');

        Faq::factory()->count(55)->create();
        $this->getJson('/api/v1/agent/faqs')->assertJsonCount(50, 'data');
    }

    public function test_search_inbox_id_must_be_workable_unless_view_all(): void
    {
        $team = Team::factory()->create();
        $closed = Inbox::factory()->create();
        $closed->teams()->attach($team);
        $this->scope(Faq::factory()->create(), $closed);

        Sanctum::actingAs($this->makeAgent()->user);
        $this->getJson("/api/v1/agent/faqs?inbox_id={$closed->id}")->assertForbidden();

        $supervisor = $this->makeAgent('supervisor');
        $supervisor->user->role->permissions()->syncWithoutDetaching(
            \App\Models\Permission::where('name', 'conversations.view_all')->pluck('id'),
        );
        Sanctum::actingAs($supervisor->user->fresh());
        $this->getJson("/api/v1/agent/faqs?inbox_id={$closed->id}")->assertOk()->assertJsonCount(1, 'data');
    }

    public function test_search_requires_faqs_view(): void
    {
        $nobody = User::factory()->for(Role::create(['name' => 'nobody']))->create();
        Sanctum::actingAs($nobody);

        $this->getJson('/api/v1/agent/faqs')->assertForbidden();
    }

    public function test_suggestions_rank_by_keyword_hits_and_log_nothing(): void
    {
        $me = $this->makeAgent();
        $conversation = Conversation::factory()->active()->create(['assigned_agent_id' => $me->id, 'language' => 'ms']);
        Message::factory()->for($conversation)->create(['body' => 'saya mahu refund invois']);
        Message::factory()->for($conversation)->create(['body' => 'password']);

        $two = Faq::factory()->create(['keywords' => ['refund', 'invois']]);
        $one = Faq::factory()->create(['keywords' => ['refund', 'zzz']]);
        Faq::factory()->create(['keywords' => ['password']]);
        $draft = Faq::factory()->draft()->create(['keywords' => ['refund', 'invois']]);

        Sanctum::actingAs($me->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faq-suggestions")
            ->assertOk()
            ->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.id', $two->id)
            ->assertJsonPath('data.1.id', $one->id);

        $this->assertSame(0, FaqQuery::count());
        $this->assertSame(0, $two->fresh()->usage_count);
        $this->assertSame(0, $draft->fresh()->usage_count);
    }

    public function test_suggestions_empty_without_visitor_message(): void
    {
        $me = $this->makeAgent();
        $conversation = Conversation::factory()->active()->create(['assigned_agent_id' => $me->id]);
        Message::factory()->for($conversation)->fromAgent()->create(['body' => 'refund']);
        Faq::factory()->create(['keywords' => ['refund']]);

        Sanctum::actingAs($me->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faq-suggestions")
            ->assertOk()
            ->assertJsonCount(0, 'data');
    }

    public function test_suggestions_forbidden_for_agent_without_access(): void
    {
        $other = $this->makeAgent();
        $conversation = Conversation::factory()->active()->create(['assigned_agent_id' => $other->id]);

        Sanctum::actingAs($this->makeAgent()->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faq-suggestions")->assertForbidden();
    }

    public function test_used_increments_usage(): void
    {
        $faq = Faq::factory()->create(['usage_count' => 4]);
        Sanctum::actingAs($this->makeAgent()->user);

        $this->postJson("/api/v1/agent/faqs/{$faq->id}/used")->assertNoContent();

        $this->assertSame(5, $faq->fresh()->usage_count);
    }

    public function test_used_is_404_for_unapproved_or_unworkable_inbox_faqs(): void
    {
        $team = Team::factory()->create();
        $closed = Inbox::factory()->create();
        $closed->teams()->attach($team);

        $draft = Faq::factory()->create(['status' => FaqStatus::InReview]);
        $hidden = $this->scope(Faq::factory()->create(), $closed);

        Sanctum::actingAs($this->makeAgent()->user);

        $this->postJson("/api/v1/agent/faqs/{$draft->id}/used")->assertNotFound();
        $this->postJson("/api/v1/agent/faqs/{$hidden->id}/used")->assertNotFound();
        $this->assertSame(0, $hidden->fresh()->usage_count);
    }
}
