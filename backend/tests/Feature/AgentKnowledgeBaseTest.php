<?php

namespace Tests\Feature;

use App\Enums\FaqStatus;
use App\Models\Agent;
use App\Models\Conversation;
use App\Models\Faq;
use App\Models\FaqCategory;
use App\Models\FaqDocument;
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

    /** A conversation the agent owns, in the given inbox, in the given language. */
    private function conversationFor(Agent $agent, ?Inbox $inbox = null, string $language = 'ms'): Conversation
    {
        return Conversation::factory()->active()->create([
            'assigned_agent_id' => $agent->id,
            'inbox_id' => ($inbox ?? Inbox::factory()->create())->id,
            'language' => $language,
        ]);
    }

    public function test_search_returns_only_approved_faqs_visible_to_the_conversation_inbox(): void
    {
        $inbox = Inbox::factory()->create();
        $other = Inbox::factory()->create();

        $open = Faq::factory()->create(['question' => 'Open refund?']);
        $scoped = $this->scope(Faq::factory()->create(['question' => 'Scoped refund?']), $inbox);
        $elsewhere = $this->scope(Faq::factory()->create(['question' => 'Other refund?']), $other);
        Faq::factory()->draft()->create(['question' => 'Draft refund?']);
        Faq::factory()->english()->create(['question' => 'English refund?']);
        Faq::factory()->create(['question' => 'Unrelated?', 'answer' => 'x', 'keywords' => ['y']]);

        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me, $inbox);
        Sanctum::actingAs($me->user);

        $ids = fn (array $query) => collect($this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs?".http_build_query($query))
            ->assertOk()->json('data'))->pluck('id')->sort()->values()->all();

        $this->assertEqualsCanonicalizing([$open->id, $scoped->id], $ids(['search' => 'refund']));
        $this->assertEqualsCanonicalizing([$open->id, $scoped->id], $ids(['search' => 'REFUND']));
        $this->assertNotContains($elsewhere->id, $ids([]));
    }

    public function test_search_uses_the_conversation_language(): void
    {
        $ms = Faq::factory()->create(['question' => 'Bahasa']);
        $en = Faq::factory()->english()->create(['question' => 'English']);

        $me = $this->makeAgent();
        Sanctum::actingAs($me->user);

        $this->getJson('/api/v1/agent/conversations/'.$this->conversationFor($me, null, 'en')->uuid.'/faqs')
            ->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $en->id);
        $this->getJson('/api/v1/agent/conversations/'.$this->conversationFor($me, null, 'ms')->uuid.'/faqs')
            ->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $ms->id)
            ->assertJsonStructure(['data' => [['id', 'language', 'question', 'answer', 'slug', 'category']]]);
    }

    public function test_search_filters_by_category_id(): void
    {
        $billing = FaqCategory::factory()->create();
        $tech = FaqCategory::factory()->create();
        $inBilling = Faq::factory()->create(['question' => 'Billing one']);
        $inTech = Faq::factory()->create(['question' => 'Tech one']);
        FaqGroup::where('translation_group', $inBilling->translation_group)->update(['category_id' => $billing->id]);
        FaqGroup::where('translation_group', $inTech->translation_group)->update(['category_id' => $tech->id]);

        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs?category_id={$billing->id}")
            ->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $inBilling->id);
        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs?category_id={$billing->id}&search=tech")
            ->assertOk()->assertJsonCount(0, 'data');
        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs")
            ->assertOk()->assertJsonCount(2, 'data');
    }

    public function test_search_orders_by_usage_then_question_and_caps_at_fifty(): void
    {
        Faq::factory()->create(['question' => 'B low', 'usage_count' => 1]);
        Faq::factory()->create(['question' => 'A low', 'usage_count' => 1]);
        Faq::factory()->create(['question' => 'Z top', 'usage_count' => 9]);

        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $url = "/api/v1/agent/conversations/{$conversation->uuid}/faqs";
        $this->getJson($url)
            ->assertJsonPath('data.0.question', 'Z top')
            ->assertJsonPath('data.1.question', 'A low')
            ->assertJsonPath('data.2.question', 'B low');

        Faq::factory()->count(55)->create();
        $this->getJson($url)->assertJsonCount(50, 'data');
    }

    public function test_assigned_agent_outside_the_inbox_teams_can_search_and_record_use(): void
    {
        // A team-restricted inbox this agent's teams do not work (e.g. a MiCC
        // chat Ignite assigned to them): conversation access still admits them.
        $team = Team::factory()->create();
        $closed = Inbox::factory()->create();
        $closed->teams()->attach($team);
        $elsewhere = Inbox::factory()->create();

        $open = Faq::factory()->create(['question' => 'Open one']);
        $scoped = $this->scope(Faq::factory()->create(['question' => 'Closed inbox one']), $closed);
        $foreign = $this->scope(Faq::factory()->create(['question' => 'Elsewhere one']), $elsewhere);

        $me = $this->makeAgent();
        $this->assertFalse($me->workableInboxIds()->contains($closed->id));
        $conversation = $this->conversationFor($me, $closed);
        Sanctum::actingAs($me->user);

        $ids = collect($this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs")
            ->assertOk()->json('data'))->pluck('id')->all();
        $this->assertEqualsCanonicalizing([$open->id, $scoped->id], $ids);
        $this->assertNotContains($foreign->id, $ids);

        $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs/{$scoped->id}/used")->assertNoContent();
        $this->assertSame(1, $scoped->fresh()->usage_count);
    }

    public function test_agent_without_access_to_the_conversation_gets_403(): void
    {
        $team = Team::factory()->create();
        $closed = Inbox::factory()->create();
        $closed->teams()->attach($team);
        $faq = Faq::factory()->create();

        $owner = $this->makeAgent();
        $conversation = $this->conversationFor($owner, $closed);

        Sanctum::actingAs($this->makeAgent()->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs")->assertForbidden();
        $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs/{$faq->id}/used")->assertForbidden();
        $this->assertSame(0, $faq->fresh()->usage_count);
    }

    public function test_search_requires_faqs_view(): void
    {
        $nobody = User::factory()->for(Role::create(['name' => 'nobody']))->create();
        $conversation = Conversation::factory()->active()->create();
        $faq = Faq::factory()->create();
        Sanctum::actingAs($nobody);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs")->assertForbidden();
        $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs/{$faq->id}/used")->assertForbidden();
    }

    public function test_old_inbox_based_routes_are_gone(): void
    {
        $faq = Faq::factory()->create();
        Sanctum::actingAs($this->makeAgent()->user);

        $this->getJson('/api/v1/agent/faqs')->assertNotFound();
        $this->postJson("/api/v1/agent/faqs/{$faq->id}/used")->assertNotFound();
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

    private function withDocument(Faq $faq): FaqDocument
    {
        return FaqGroup::where('translation_group', $faq->translation_group)->firstOrFail()->documents()->create([
            'uuid' => (string) \Illuminate\Support\Str::uuid(),
            'version' => 1,
            'disk' => 'local',
            'path' => 'faq-documents/x/guide.pdf',
            'name' => 'guide.pdf',
            'mime_type' => 'application/pdf',
            'size' => 1234,
        ]);
    }

    public function test_faq_list_includes_the_current_document(): void
    {
        $faq = Faq::factory()->create();
        $doc = $this->withDocument($faq);
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs")
            ->assertOk()
            ->assertJsonPath('data.0.document', ['uuid' => $doc->uuid, 'name' => 'guide.pdf', 'size' => 1234]);
    }

    public function test_suggestions_include_the_current_document(): void
    {
        $me = $this->makeAgent();
        $conversation = Conversation::factory()->active()->create(['assigned_agent_id' => $me->id, 'language' => 'ms']);
        Message::factory()->for($conversation)->create(['body' => 'saya mahu refund']);
        $faq = Faq::factory()->create(['keywords' => ['refund']]);
        $doc = $this->withDocument($faq);
        Sanctum::actingAs($me->user);

        $this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faq-suggestions")
            ->assertOk()
            ->assertJsonPath('data.0.document', ['uuid' => $doc->uuid, 'name' => 'guide.pdf', 'size' => 1234]);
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
        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me);
        Sanctum::actingAs($me->user);

        $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs/{$faq->id}/used")->assertNoContent();

        $this->assertSame(5, $faq->fresh()->usage_count);
    }

    public function test_used_is_404_for_invisible_faqs(): void
    {
        $inbox = Inbox::factory()->create();
        $draft = Faq::factory()->create(['status' => FaqStatus::InReview]);
        $hidden = $this->scope(Faq::factory()->create(), Inbox::factory()->create());

        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me, $inbox);
        Sanctum::actingAs($me->user);

        foreach ([$draft, $hidden] as $faq) {
            $this->postJson("/api/v1/agent/conversations/{$conversation->uuid}/faqs/{$faq->id}/used")->assertNotFound();
            $this->assertSame(0, $faq->fresh()->usage_count);
        }
    }

    public function test_suggestions_exclude_faqs_scoped_to_another_inbox(): void
    {
        $a = Inbox::factory()->create();
        $b = Inbox::factory()->create();

        $unscoped = Faq::factory()->create(['keywords' => ['refund']]);
        $inA = $this->scope(Faq::factory()->create(['keywords' => ['refund']]), $a);
        $inB = $this->scope(Faq::factory()->create(['keywords' => ['refund']]), $b);

        $me = $this->makeAgent();
        $conversation = $this->conversationFor($me, $a);
        Message::factory()->for($conversation)->create(['body' => 'I want a refund please']);
        Sanctum::actingAs($me->user);

        $ids = collect($this->getJson("/api/v1/agent/conversations/{$conversation->uuid}/faq-suggestions")
            ->assertOk()->json('data'))->pluck('id')->all();

        $this->assertEqualsCanonicalizing([$unscoped->id, $inA->id], $ids);
        $this->assertNotContains($inB->id, $ids);
    }
}
