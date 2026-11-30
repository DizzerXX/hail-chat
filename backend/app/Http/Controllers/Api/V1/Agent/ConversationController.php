<?php

namespace App\Http\Controllers\Api\V1\Agent;

use App\Enums\ConversationStatus;
use App\Enums\SenderType;
use App\Events\AgentTyping;
use App\Http\Controllers\Controller;
use App\Http\Requests\RerouteConversationRequest;
use App\Http\Requests\SendMessageRequest;
use App\Http\Requests\StoreAttachmentRequest;
use App\Http\Requests\TypingRequest;
use App\Http\Resources\ConversationResource;
use App\Http\Resources\KbArticleResource;
use App\Http\Resources\MessageResource;
use App\Models\Agent;
use App\Models\Conversation;
use App\Models\KbArticle;
use App\Models\KbDocument;
use App\Models\Team;
use App\Services\ConversationService;
use App\Services\Kb\KbMatcher;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ConversationController extends Controller
{
    public function __construct(private ConversationService $conversations)
    {
    }

    public function index(Request $request): AnonymousResourceCollection
    {
        $validated = $request->validate([
            'scope' => ['sometimes', Rule::in(['mine', 'queue', 'all'])],
            'status' => ['sometimes', Rule::enum(ConversationStatus::class)],
            'inbox_id' => ['sometimes', 'integer'],
            'q' => ['sometimes', 'string', 'max:120'],
        ]);

        $scope = $validated['scope'] ?? 'mine';

        $query = Conversation::query()
            ->with(['inbox', 'assignedAgent', 'team'])
            ->orderByDesc('last_activity_at');

        match ($scope) {
            'mine' => $query->where('assigned_agent_id', $this->requireAgent($request)->id),
            'queue' => $this->scopeQueue($query, $this->requireAgent($request)),
            'all' => abort_unless($request->user()->hasPermission('conversations.view_all'), 403),
        };

        // Inbox access limits what an agent may pick up, so it applies to the
        // queue. "Mine" is already yours - on a MiCC inbox Ignite chose you -
        // and "all" requires conversations.view_all, which is never scoped.
        if ($scope === 'queue' && ! $request->user()->hasPermission('conversations.view_all')) {
            $query->inAgentInboxes($this->requireAgent($request));
        }

        if (isset($validated['status'])) {
            $query->where('status', $validated['status']);
        }

        if (isset($validated['inbox_id'])) {
            $query->where('inbox_id', $validated['inbox_id']);
        }

        $term = trim($validated['q'] ?? '');
        if (mb_strlen($term) >= 2) {
            // Match the visitor's details or any message body (the transcript).
            // Grouped so it never widens the scope constraints above.
            $like = '%'.str_replace(['%', '_'], ['\%', '\_'], $term).'%';
            $query->where(function (Builder $sub) use ($like): void {
                $sub->where('visitor_name', 'ilike', $like)
                    ->orWhere('visitor_email', 'ilike', $like)
                    ->orWhere('visitor_phone', 'ilike', $like)
                    ->orWhereHas('messages', fn (Builder $m) => $m->where('body', 'ilike', $like));
            });
        }

        return ConversationResource::collection($query->paginate(25));
    }

    public function show(Request $request, Conversation $conversation): ConversationResource
    {
        $this->authorizeView($request, $conversation);

        $request->attributes->set('agent_conversation_view', true);

        return ConversationResource::make(
            $conversation->load(['inbox', 'assignedAgent', 'team', 'messages.agent', 'messages.attachments', 'events', 'viewedKbArticles'])
        );
    }

    public function accept(Request $request, Conversation $conversation): ConversationResource
    {
        $accepted = $this->conversations->accept($conversation, $this->requireAgent($request));

        return ConversationResource::make($accepted->load(['inbox', 'assignedAgent', 'team']));
    }

    public function claim(Request $request, Conversation $conversation): ConversationResource
    {
        // No authorizeView() here: claiming *is* how an agent gains visibility of
        // a MiCC-routed conversation. The service vets the state and ownership.
        $claimed = $this->conversations->claim($conversation, $this->requireAgent($request));

        return ConversationResource::make($claimed->load(['inbox', 'assignedAgent', 'team']));
    }

    public function close(Request $request, Conversation $conversation): ConversationResource
    {
        $this->authorizeHandle($request, $conversation);

        $closed = $this->conversations->close($conversation, 'agent');

        return ConversationResource::make($closed->load(['inbox', 'assignedAgent', 'team']));
    }

    public function message(SendMessageRequest $request, Conversation $conversation): JsonResponse
    {
        $message = $this->conversations->agentMessage(
            $conversation,
            $this->requireAgent($request),
            $request->validated('body'),
        );

        return MessageResource::make($message->load('agent'))->response()->setStatusCode(201);
    }

    public function attachment(StoreAttachmentRequest $request, Conversation $conversation): JsonResponse
    {
        $message = $this->conversations->agentAttachment(
            $conversation,
            $this->requireAgent($request),
            $request->validated('body'),
            [$request->file('file')],
        );

        return MessageResource::make($message->load('agent', 'attachments'))->response()->setStatusCode(201);
    }

    public function history(Request $request, Conversation $conversation): JsonResponse
    {
        $this->authorizeView($request, $conversation);

        $prior = $conversation->contact_id === null ? collect() : Conversation::query()
            ->where('contact_id', $conversation->contact_id)
            ->whereKeyNot($conversation->id)
            ->with('inbox')
            ->orderByDesc('created_at')
            ->limit(20)
            ->get()
            ->map(fn (Conversation $c) => [
                'uuid' => $c->uuid,
                'status' => $c->status,
                'inbox' => $c->inbox?->name,
                'created_at' => $c->created_at,
                'closed_at' => $c->closed_at,
            ]);

        $contact = $conversation->contact()->first();

        return response()->json(['data' => [
            'contact' => $contact === null ? null : [
                'id' => $contact->id,
                'name' => $contact->name,
                'email' => $contact->email,
                'phone' => $contact->phone,
            ],
            'conversations' => $prior->values(),
        ]]);
    }

    public function note(SendMessageRequest $request, Conversation $conversation): JsonResponse
    {
        $message = $this->conversations->agentNote(
            $conversation,
            $this->requireAgent($request),
            $request->validated('body'),
        );

        return MessageResource::make($message->load('agent'))->response()->setStatusCode(201);
    }

    public function reroute(RerouteConversationRequest $request, Conversation $conversation): ConversationResource
    {
        $team = $request->filled('team_id') ? Team::findOrFail($request->validated('team_id')) : null;
        $agent = $request->filled('agent_id') ? Agent::findOrFail($request->validated('agent_id')) : null;

        $rerouted = $this->conversations->reroute($conversation, $team, $agent, $request->user()?->agent);

        return ConversationResource::make($rerouted->load(['inbox', 'assignedAgent', 'team']));
    }

    public function typing(TypingRequest $request, Conversation $conversation): Response
    {
        $agent = $this->requireAgent($request);

        $this->authorizeHandle($request, $conversation);

        broadcast(new AgentTyping($conversation, $agent, $request->boolean('typing', true)));

        return response()->noContent();
    }

    private function scopeQueue(Builder $query, Agent $agent): Builder
    {
        return $query
            ->where('status', ConversationStatus::AwaitingAcceptance)
            ->where(function (Builder $query) use ($agent) {
                $query
                    ->where('assigned_agent_id', $agent->id)
                    ->orWhere(function (Builder $query) use ($agent) {
                        $query
                            ->whereNull('assigned_agent_id')
                            ->where(function (Builder $query) use ($agent) {
                                $query
                                    ->whereNull('team_id')
                                    ->orWhereIn('team_id', $agent->teams()->select('teams.id'));
                            });
                    });
            });
    }

    /** KB articles worth offering for the visitor's opening message. Read-only. */
    public function kbSuggestions(Request $request, Conversation $conversation, KbMatcher $matcher): AnonymousResourceCollection
    {
        $this->authorizeView($request, $conversation);

        $first = $conversation->messages()->reorder()
            ->where('sender_type', SenderType::Visitor->value)
            ->orderBy('id')
            ->first();

        $articles = $first === null
            ? collect()
            : $matcher->suggest($first->body, $conversation->language, $conversation->inbox, includeAgentsOnly: true);

        return KbArticleResource::collection($articles);
    }

    /**
     * Searchable KB for the conversation on screen: its language and inbox,
     * gated by the same rule as opening the conversation.
     */
    public function kbArticles(Request $request, Conversation $conversation): AnonymousResourceCollection
    {
        $this->authorizeView($request, $conversation);

        $validated = $request->validate([
            'search' => ['sometimes', 'nullable', 'string', 'max:200'],
            'category_id' => ['sometimes', 'integer'],
        ]);

        $search = $validated['search'] ?? null;

        $articles = KbArticle::query()
            ->visibleTo($conversation->inbox, true)
            ->language($conversation->language)
            ->when(isset($validated['category_id']), fn ($q) => $q->whereHas(
                'group',
                fn ($g) => $g->where('category_id', $validated['category_id']),
            ))
            ->when($search !== null && $search !== '', function ($q) use ($search) {
                $like = '%'.addcslashes($search, '\\%_').'%';

                $q->where(fn ($w) => $w
                    ->where('question', 'ilike', $like)
                    ->orWhere('answer', 'ilike', $like)
                    ->orWhereRaw('keywords::text ilike ?', [$like]));
            })
            ->with('group.category', 'group.currentDocument')
            ->orderByDesc('usage_count')
            ->orderBy('question')
            ->limit(50)
            ->get();

        return KbArticleResource::collection($articles);
    }

    /** An agent used this article in the conversation: bump its usage count. */
    public function kbUsed(Request $request, Conversation $conversation, KbArticle $article): Response
    {
        $this->authorizeView($request, $conversation);

        // Same visibility as the list: fails closed for a null group or an unapproved KB article.
        abort_unless(
            KbArticle::query()->visibleTo($conversation->inbox, true)->whereKey($article->id)->exists(),
            404,
        );

        $article->increment('usage_count');

        return response()->noContent();
    }

    /**
     * Stream a KB document to an agent: the current version of a group they can
     * see for this inbox, agents-only included. Not a customer download, so no
     * webhook and no kb-download throttle.
     */
    public function kbDocument(Request $request, Conversation $conversation, KbDocument $kbDocument): StreamedResponse
    {
        $this->authorizeView($request, $conversation);

        $group = $kbDocument->group()->first();

        abort_unless(
            $group !== null
                && $group->currentDocument()->value('id') === $kbDocument->id
                && KbArticle::query()
                    ->visibleTo($conversation->inbox, true)
                    ->where('translation_group', $group->translation_group)
                    ->exists(),
            404,
        );

        return $kbDocument->download();
    }

    public function kbSendDocument(Request $request, Conversation $conversation, KbArticle $article): JsonResponse
    {
        $this->authorizeView($request, $conversation);

        $article = KbArticle::query()
            ->visibleTo($conversation->inbox, true)
            ->with('group.currentDocument')
            ->find($article->id);
        $document = $article?->group?->currentDocument;
        abort_unless($document !== null, 404);

        $message = $this->conversations->agentKbDocument($conversation, $this->requireAgent($request), $document);

        $article->increment('usage_count');

        return MessageResource::make($message->load('agent', 'attachments'))->response()->setStatusCode(201);
    }

    private function requireAgent(Request $request): Agent
    {
        $agent = $request->user()->agent;

        abort_unless($agent !== null, 403, 'This account has no agent profile.');

        return $agent;
    }

    private function authorizeView(Request $request, Conversation $conversation): void
    {
        $user = $request->user();

        if ($user->hasPermission('conversations.view_all')) {
            return;
        }

        $agent = $this->requireAgent($request);

        // Assigned to you is always yours to open. On a MiCC inbox, Ignite picks
        // the agent and the embed claims on arrival, so inbox access must not
        // lock out the agent who just accepted.
        if ($conversation->assigned_agent_id === $agent->id) {
            return;
        }

        // Inbox access gates everything you do not already own.
        abort_unless(
            $agent->workableInboxIds()->contains($conversation->inbox_id),
            403,
            'Your team does not work this inbox.',
        );

        // Any open conversation nobody owns yet: either still queued, or active
        // but unassigned because MiCC ACD'd it to one of its own agents (the
        // poller cannot tell us which). The latter is what the embedded chat
        // window loads before claiming it.
        $isUnowned = $conversation->assigned_agent_id === null
            && $conversation->status->isOpen()
            && ($conversation->team_id === null || $agent->teams()->whereKey($conversation->team_id)->exists());

        abort_unless($isUnowned, 403, 'You cannot view this conversation.');
    }

    private function authorizeHandle(Request $request, Conversation $conversation): void
    {
        if ($request->user()->hasPermission('conversations.assign')) {
            return;
        }

        $agent = $this->requireAgent($request);

        abort_unless(
            $conversation->assigned_agent_id === $agent->id,
            403,
            'This conversation is assigned to another agent.',
        );
    }
}
