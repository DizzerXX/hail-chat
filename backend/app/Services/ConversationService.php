<?php

namespace App\Services;

use App\Enums\AgentStatus;
use App\Enums\ChannelType;
use App\Enums\ConversationStatus;
use App\Enums\SenderType;
use App\Enums\WebhookEvent;
use App\Events\ConversationCreated;
use App\Events\ConversationUpdated;
use App\Events\MessageSent;
use App\Http\Resources\ConversationResource;
use App\Models\Agent;
use App\Models\Contact;
use App\Models\KbArticle;
use App\Models\KbDocument;
use App\Models\Attachment;
use App\Models\Conversation;
use App\Models\Inbox;
use App\Models\Message;
use App\Models\Team;
use App\Services\Kb\KbMatcher;
use App\Services\WorkItems\WorkItemProviderResolver;
use App\Services\Webhooks\WebhookDispatcher;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class ConversationService
{
    public function __construct(
        private WorkItemProviderResolver $providers,
        private KbMatcher $kbMatcher,
        private WebhookDispatcher $webhooks,
        private PreChatForm $preChat,
    ) {
    }

    /**
     * Start a conversation from the public widget: create it with the first
     * visitor message, then either engage the KB article bot or queue it for agents.
     */
    public function start(Inbox $inbox, array $visitor, string $messageBody): Conversation
    {
        [$conversation, $firstMessage] = DB::transaction(function () use ($inbox, $visitor, $messageBody) {
            // Match (or create) the contact so a returning visitor's prior chats
            // are linked and surfaced to agents.
            $contact = Contact::resolveFor([
                'name' => $visitor['visitor_name'] ?? null,
                'email' => $visitor['visitor_email'] ?? null,
                'phone' => $visitor['visitor_phone'] ?? null,
            ]);

            $conversation = $inbox->conversations()->create([
                'contact_id' => $contact?->id,
                'status' => ConversationStatus::Pending,
                'language' => $visitor['language'] ?? config('tdechat.default_language'),
                'visitor_name' => $visitor['visitor_name'] ?? null,
                'visitor_email' => $visitor['visitor_email'] ?? null,
                'visitor_phone' => $visitor['visitor_phone'] ?? null,
                'meta' => $this->buildMeta($inbox, $visitor),
                'last_activity_at' => now(),
            ]);

            $message = $conversation->messages()->create([
                'sender_type' => SenderType::Visitor,
                'body' => $messageBody,
            ]);

            $this->recordViewedKbArticles($conversation, $visitor['viewed_kb_article_ids'] ?? []);

            return [$conversation, $message];
        });

        broadcast(new ConversationCreated($conversation));
        $this->maybeAutoTranslate($firstMessage);
        $this->webhooks->dispatch(
            WebhookEvent::ConversationStarted,
            ['conversation' => $this->payload($conversation)],
            $inbox,
        );

        if ($inbox->bot_enabled) {
            $conversation->status = ConversationStatus::Bot;
            $conversation->save();
            $this->botRespond($conversation, $messageBody);
        } else {
            $this->queueForAgents($conversation);
        }

        return $conversation->refresh()->load(['inbox', 'assignedAgent', 'team', 'messages.agent']);
    }

    /**
     * Append a visitor message; while the bot owns the conversation it also
     * gets a chance to answer.
     */
    public function visitorMessage(Conversation $conversation, string $body): Message
    {
        abort_unless($conversation->status->isOpen(), 409, 'This conversation is closed.');

        // A real message means the visitor is present — cancel any pending
        // "left the page" abandonment from an earlier unload.
        $this->markVisitorPresent($conversation);

        $message = $this->appendMessage($conversation, SenderType::Visitor, $body);

        if ($conversation->status === ConversationStatus::Bot) {
            $this->botRespond($conversation, $body);
        }

        return $message;
    }

    /**
     * A visitor attachment (with an optional caption). Attachments are for
     * human conversations, so the bot never responds to them.
     *
     * @param  list<UploadedFile>  $files
     */
    public function visitorAttachment(Conversation $conversation, ?string $body, array $files): Message
    {
        abort_unless($conversation->status->isOpen(), 409, 'This conversation is closed.');

        return $this->appendMessage($conversation, SenderType::Visitor, $body ?? '', null, null, $files);
    }

    /**
     * Send a KB document into the chat as a copy: a new file and attachment row,
     * so later edits or deletion of the KB document leave the chat untouched.
     * Same guards and append/broadcast path as agentAttachment().
     */
    public function agentKbDocument(Conversation $conversation, Agent $agent, KbDocument $document): Message
    {
        abort_unless(
            $conversation->status === ConversationStatus::Active,
            409,
            'Messages can only be sent in active conversations.',
        );

        if ($conversation->assigned_agent_id !== $agent->id && ! $agent->user->hasPermission('conversations.assign')) {
            abort(403, 'This conversation is assigned to another agent.');
        }

        $source = Storage::disk($document->disk);
        abort_unless($source->exists($document->path), 404);

        $disk = (string) config('attachments.disk');
        $extension = pathinfo($document->name, PATHINFO_EXTENSION) ?: pathinfo($document->path, PATHINFO_EXTENSION);
        $path = 'attachments/'.$conversation->uuid.'/'.Str::uuid().($extension !== '' ? '.'.strtolower($extension) : '');

        // Disks are configured with throw=false, so a failed read or write must be
        // checked here, before any message or attachment row exists.
        $stream = $source->readStream($document->path);
        $copied = $stream !== null && Storage::disk($disk)->put($path, $stream);
        if (is_resource($stream)) {
            fclose($stream);
        }
        abort_unless($copied, 500, 'Could not copy the document.');

        return $this->appendMessage($conversation, SenderType::Agent, '', $agent, null, [], true, [[
            'disk' => $disk,
            'path' => $path,
            'name' => $document->name,
            'mime_type' => $document->mime_type,
            'size' => $document->size,
        ]]);
    }

    /**
     * Hand the conversation to human agents (visitor request or bot miss).
     */
    public function escalate(Conversation $conversation): Conversation
    {
        abort_unless(in_array($conversation->status, [
            ConversationStatus::Pending,
            ConversationStatus::Bot,
        ], true), 409, 'Only bot conversations can be escalated.');

        $this->queueForAgents($conversation);

        $this->webhooks->dispatch(
            WebhookEvent::ConversationEscalated,
            ['conversation' => $this->payload($conversation)],
            $conversation->inbox,
        );

        return $conversation;
    }

    /**
     * The visitor's place in line while queued (1-based), or null when not
     * queued. Mitel reports it (polled from MiCC); standalone counts the queued
     * conversations ahead in the same team/inbox queue.
     */
    public function queuePosition(Conversation $conversation): ?int
    {
        if ($conversation->status !== ConversationStatus::AwaitingAcceptance) {
            return null;
        }

        if ($conversation->inbox->channel_type === ChannelType::MitelOpenMedia) {
            $position = $conversation->meta['mitel']['position_in_queue'] ?? null;

            return is_numeric($position) ? (int) $position : null;
        }

        $ahead = Conversation::query()
            ->where('status', ConversationStatus::AwaitingAcceptance)
            ->where('inbox_id', $conversation->inbox_id)
            // An agent of another team won't pick a team-routed chat, so scope to
            // the same team when routed, else the inbox-wide unrouted queue.
            ->when(
                $conversation->team_id !== null,
                fn ($query) => $query->where('team_id', $conversation->team_id),
                fn ($query) => $query->whereNull('team_id'),
            )
            ->where('id', '<', $conversation->id)
            ->count();

        return $ahead + 1;
    }

    /**
     * Queue position + a rough wait estimate + agent presence, for the widget's
     * waiting screen. Standalone only — Mitel queues are owned by MiCC, so those
     * carry no estimate and never trigger the "no agents" notice.
     *
     * @return array{queue_position: int|null, estimated_wait_seconds: int|null, agents_online: bool}
     */
    public function queueEstimate(Conversation $conversation): array
    {
        $position = $this->queuePosition($conversation);

        if ($conversation->inbox->channel_type === ChannelType::MitelOpenMedia) {
            return ['queue_position' => $position, 'estimated_wait_seconds' => null, 'agents_online' => true];
        }

        // Agents who could pick this up: the routed team, or everyone for the
        // general queue (mirrors the agent-side queue visibility).
        $statuses = Agent::query()
            ->when(
                $conversation->team_id !== null,
                fn ($query) => $query->whereHas('teams', fn ($team) => $team->whereKey($conversation->team_id)),
            )
            ->pluck('status');

        $online = $statuses->reject(fn (AgentStatus $status) => $status === AgentStatus::Offline)->count();
        if ($online === 0) {
            // Nobody is around at all — show the "no agents online" notice.
            return ['queue_position' => $position, 'estimated_wait_seconds' => null, 'agents_online' => false];
        }

        // Capacity that actually drains the queue: available now, or busy (they free up).
        $capacity = $statuses
            ->filter(fn (AgentStatus $status) => in_array($status, [AgentStatus::Available, AgentStatus::Busy], true))
            ->count();

        $eta = ($position === null || $capacity === 0)
            ? null
            : (int) ceil($position * $this->averageHandleSeconds() / $capacity);

        return ['queue_position' => $position, 'estimated_wait_seconds' => $eta, 'agents_online' => true];
    }

    /** Recent mean handle time (accept→close), cached; falls back to the configured default. */
    private function averageHandleSeconds(): float
    {
        return Cache::remember('queue.avg_handle_seconds', 60, function (): float {
            $avg = Conversation::query()
                ->where('status', ConversationStatus::Closed)
                ->whereNotNull('accepted_at')
                ->where('closed_at', '>=', now()->subDays(7))
                ->selectRaw('avg(extract(epoch from (closed_at - accepted_at))) as seconds')
                ->value('seconds');

            return $avg !== null ? (float) $avg : (float) config('chat.wait_time_default_seconds', 300);
        });
    }

    /**
     * Delete the stored attachment blobs for the given conversations. The DB
     * cascade drops attachment rows on forceDelete but not the files on disk, so
     * this must run first. Shared by the recycle-bin purge and manual erase.
     *
     * @param  iterable<int>  $conversationIds
     */
    public function deleteAttachmentFiles(iterable $conversationIds): void
    {
        Attachment::query()
            ->whereHas('message', fn ($query) => $query->whereIn('conversation_id', $conversationIds))
            ->get(['disk', 'path'])
            ->each(fn (Attachment $attachment) => Storage::disk($attachment->disk)->delete($attachment->path));
    }

    /** Permanently remove a conversation (files + rows). Irreversible. */
    public function permanentlyDelete(Conversation $conversation): void
    {
        $this->deleteAttachmentFiles([$conversation->id]);
        $conversation->forceDelete();
    }

    public function accept(Conversation $conversation, Agent $agent): Conversation
    {
        abort_unless(
            $conversation->status === ConversationStatus::AwaitingAcceptance,
            409,
            'This conversation is not awaiting acceptance.',
        );

        $this->assertAgentFree($conversation, $agent);

        $canOverride = $agent->user->hasPermission('conversations.assign');

        if ($conversation->assigned_agent_id !== null && $conversation->assigned_agent_id !== $agent->id && ! $canOverride) {
            abort(403, 'This conversation is offered to another agent.');
        }

        if (
            $conversation->assigned_agent_id === null
            && $conversation->team_id !== null
            && ! $canOverride
            && ! $agent->teams()->whereKey($conversation->team_id)->exists()
        ) {
            abort(403, 'This conversation is queued for another team.');
        }

        $conversation->forceFill([
            'assigned_agent_id' => $agent->id,
            'status' => ConversationStatus::Active,
            'accepted_at' => now(),
            'last_activity_at' => now(),
        ])->save();

        $conversation->recordEvent('accepted', 'agent', $agent->displayName());

        broadcast(new ConversationUpdated($conversation));

        return $conversation;
    }

    /**
     * Attach an agent to a conversation that is open but unowned.
     *
     * This exists for the embedded chat window MiCC opens once an agent accepts
     * the work item in Ignite: by then the poller has usually already moved the
     * conversation to active (MiCC ACD'd it) while leaving assigned_agent_id
     * null, because MiCC never tells us which of its agents took the item. In
     * that state accept() would 409 and the agent could not even reply, so the
     * embed claims ownership instead. Idempotent when the caller already owns it.
     */
    public function claim(Conversation $conversation, Agent $agent): Conversation
    {
        if ($conversation->assigned_agent_id === $agent->id && $conversation->status === ConversationStatus::Active) {
            return $conversation;
        }

        if ($conversation->status === ConversationStatus::AwaitingAcceptance) {
            return $this->accept($conversation, $agent);
        }

        abort_unless(
            $conversation->status === ConversationStatus::Active,
            409,
            'This conversation is no longer open.',
        );

        // On a MiCC inbox, Ignite owns case routing: an agent opening the embed
        // has just been transferred the case there, so let them take it over
        // from the previous agent. Standalone stays protected (no stealing an
        // active chat without the reassign permission).
        $isMitel = $conversation->inbox->channel_type === ChannelType::MitelOpenMedia;

        abort_unless(
            $conversation->assigned_agent_id === null
                || $isMitel
                || $agent->user->hasPermission('conversations.assign'),
            409,
            'This conversation is assigned to another agent.',
        );

        $this->assertAgentFree($conversation, $agent);

        // Capture the outgoing agent before we overwrite it, so the audit trail
        // can show "transferred from A to B".
        $previousName = $conversation->assignedAgent?->displayName();
        $reassignment = $conversation->assigned_agent_id !== null;

        $conversation->forceFill([
            'assigned_agent_id' => $agent->id,
            'accepted_at' => $conversation->accepted_at ?? now(),
            'last_activity_at' => now(),
        ])->save();

        $conversation->recordEvent(
            $reassignment ? 'transferred' : 'accepted',
            'agent',
            $agent->displayName(),
            $reassignment && $previousName !== null ? ['from' => $previousName] : [],
        );

        broadcast(new ConversationUpdated($conversation));

        return $conversation;
    }

    public function agentMessage(Conversation $conversation, Agent $agent, string $body): Message
    {
        abort_unless(
            $conversation->status === ConversationStatus::Active,
            409,
            'Messages can only be sent in active conversations.',
        );

        if ($conversation->assigned_agent_id !== $agent->id && ! $agent->user->hasPermission('conversations.assign')) {
            abort(403, 'This conversation is assigned to another agent.');
        }

        return $this->appendMessage($conversation, SenderType::Agent, $body, $agent);
    }

    /**
     * An agent attachment (with an optional caption), mirroring the guards on
     * agentMessage().
     *
     * @param  list<UploadedFile>  $files
     */
    public function agentAttachment(Conversation $conversation, Agent $agent, ?string $body, array $files): Message
    {
        abort_unless(
            $conversation->status === ConversationStatus::Active,
            409,
            'Messages can only be sent in active conversations.',
        );

        if ($conversation->assigned_agent_id !== $agent->id && ! $agent->user->hasPermission('conversations.assign')) {
            abort(403, 'This conversation is assigned to another agent.');
        }

        return $this->appendMessage($conversation, SenderType::Agent, $body ?? '', $agent, null, $files);
    }

    /**
     * An agent-only internal note. Stored as a Note message that is kept off the
     * public channel and out of the visitor transcript, and does not count as
     * conversation activity.
     */
    public function agentNote(Conversation $conversation, Agent $agent, string $body): Message
    {
        abort_unless($conversation->status->isOpen(), 409, 'Notes can only be added to open conversations.');

        if ($conversation->assigned_agent_id !== $agent->id && ! $agent->user->hasPermission('conversations.assign')) {
            abort(403, 'This conversation is assigned to another agent.');
        }

        return $this->appendMessage($conversation, SenderType::Note, $body, $agent, null, [], false);
    }

    public function close(Conversation $conversation, string $closedBy): Conversation
    {
        abort_unless($conversation->status->isOpen(), 409, 'This conversation is already closed.');

        $this->withdrawIfUnaccepted($conversation);
        $this->providers->resolve($conversation->inbox)->completeWorkItem($conversation);

        $this->appendMessage($conversation, SenderType::System, 'Conversation closed by '.$closedBy.'.');

        $conversation->recordEvent(
            'closed',
            $closedBy === 'visitor' ? 'visitor' : 'agent',
            $closedBy === 'visitor' ? null : $conversation->assignedAgent?->displayName(),
            ['by' => $closedBy],
        );

        $this->webhooks->dispatch(
            WebhookEvent::ConversationClosed,
            ['conversation' => $this->payload($conversation), 'closed_by' => $closedBy],
            $conversation->inbox,
        );

        broadcast(new ConversationUpdated($conversation));

        return $conversation;
    }

    /**
     * Auto-send a visitor-visible idle warning (as a bot message). Used by the
     * idle sweep; the text is already localised to the conversation language.
     */
    public function sendIdleWarning(Conversation $conversation, string $text): Message
    {
        return $this->appendMessage($conversation, SenderType::Bot, $text, null, ['idle_warning' => true]);
    }

    /**
     * Close a conversation the visitor abandoned. Records it as `abandoned`
     * (distinct from an agent-resolved close) after showing the visitor a final
     * message, and fires the `conversation.closed` webhook with reason `idle`.
     */
    public function expireForInactivity(Conversation $conversation, string $closingText): Conversation
    {
        if (! $conversation->status->isOpen()) {
            return $conversation;
        }

        // A visitor-visible bot message so they see why the chat ended.
        $this->appendMessage($conversation, SenderType::Bot, $closingText, null, ['idle_closed' => true]);

        return $this->abandon($conversation, 'idle');
    }

    /**
     * Abandon a chat whose visitor closed the browser tab and did not return
     * within the grace window (see IdleSweepJob). Unlike an idle timeout there's
     * no visitor-visible message — they've gone — just a system note for agents.
     */
    public function abandonAfterLeaving(Conversation $conversation): Conversation
    {
        if (! $conversation->status->isOpen()) {
            return $conversation;
        }

        $this->appendMessage($conversation, SenderType::System, 'Visitor left the chat.');

        return $this->abandon($conversation, 'visitor_left');
    }

    /**
     * Shared tail for the two visitor-side abandonments: flip to `abandoned`,
     * stamp closed_at, fire the close webhook with the reason and broadcast.
     */
    /**
     * The visitor is leaving a conversation that is still waiting in the queue
     * with no agent yet — ask the provider to withdraw the work item (a no-op
     * for standalone; a MiCC retract, if enabled, for Mitel). Never touches a
     * chat an agent has already accepted: that stays theirs to resolve.
     */
    private function withdrawIfUnaccepted(Conversation $conversation): void
    {
        if ($conversation->status === ConversationStatus::AwaitingAcceptance
            && $conversation->accepted_at === null) {
            $this->providers->resolve($conversation->inbox)->cancelWorkItem($conversation);
        }
    }

    private function abandon(Conversation $conversation, string $reason): Conversation
    {
        $this->withdrawIfUnaccepted($conversation);

        // Record who was handling it when it was abandoned — the audit trail
        // must keep the chat attributed to that agent (e.g. abandoned mid-transfer
        // stays "was with Agent A"), which is why we never clear assigned_agent_id.
        $wasWith = $conversation->assignedAgent?->displayName();

        $conversation->forceFill([
            'status' => ConversationStatus::Abandoned,
            'closed_at' => now(),
            'visitor_left_at' => null,
        ])->save();

        $conversation->recordEvent(
            'abandoned',
            $reason === 'visitor_left' ? 'visitor' : 'system',
            null,
            array_filter(['reason' => $reason, 'was_with' => $wasWith]),
        );

        $this->webhooks->dispatch(
            WebhookEvent::ConversationClosed,
            ['conversation' => $this->payload($conversation), 'closed_by' => 'system', 'reason' => $reason],
            $conversation->inbox,
        );

        broadcast(new ConversationUpdated($conversation));

        return $conversation;
    }

    /** Record that the visitor's page unloaded (starts the grace countdown). */
    public function markVisitorLeft(Conversation $conversation): void
    {
        if ($conversation->status->isOpen() && $conversation->visitor_left_at === null) {
            $conversation->forceFill(['visitor_left_at' => now()])->saveQuietly();
        }
    }

    /** Clear a pending "left the page" flag (the visitor is back / active). */
    public function markVisitorPresent(Conversation $conversation): void
    {
        if ($conversation->visitor_left_at !== null) {
            $conversation->forceFill(['visitor_left_at' => null])->saveQuietly();
        }
    }

    public function reroute(Conversation $conversation, ?Team $team, ?Agent $agent, ?Agent $by = null): Conversation
    {
        abort_unless(in_array($conversation->status, [
            ConversationStatus::AwaitingAcceptance,
            ConversationStatus::Active,
        ], true), 409, 'Only queued or active conversations can be rerouted.');

        // Targeting a busy agent would park the conversation where nobody can
        // accept it, so say so rather than creating a stuck chat.
        if ($agent !== null) {
            $this->assertAgentFree($conversation, $agent);
        }

        $this->providers->resolve($conversation->inbox)->rerouteWorkItem($conversation, $team, $agent);

        $conversation->recordEvent('rerouted', 'agent', $by?->displayName(), array_filter([
            'to_agent' => $agent?->displayName(),
            'to_team' => $team?->name,
        ]));

        broadcast(new ConversationUpdated($conversation));

        return $conversation;
    }

    /**
     * An agent handles one conversation at a time.
     *
     * Mitel inboxes are exempt: MiCC does its own routing and has its own agent
     * capacity settings, so refusing here would strand a work item it has
     * already ACD'd to that agent.
     */
    private function assertAgentFree(Conversation $conversation, Agent $agent): void
    {
        if ($conversation->inbox->channel_type === ChannelType::MitelOpenMedia) {
            return;
        }

        $busy = $agent->conversations()
            ->where('status', ConversationStatus::Active)
            ->whereKeyNot($conversation->id)
            ->exists();

        abort_if($busy, 409, 'You are already handling a conversation. Close it before taking another.');
    }

    private function queueForAgents(Conversation $conversation): void
    {
        $this->providers->resolve($conversation->inbox)->createWorkItem($conversation);

        broadcast(new ConversationUpdated($conversation));
    }

    private function botRespond(Conversation $conversation, string $query): void
    {
        $article = $this->kbMatcher->match($query, $conversation->language, $conversation);

        if ($article !== null) {
            $this->appendMessage($conversation, SenderType::Bot, $article->answer, null, ['kb_article_id' => $article->id]);

            return;
        }

        $config = $conversation->inbox->channel_config ?? [];

        if ($config['bot']['escalate_on_miss'] ?? true) {
            $this->escalate($conversation);
        }
    }

    /**
     * Link the articles the visitor opened before chatting. Ids the inbox can't
     * show (unknown, unapproved, scoped elsewhere) are dropped silently. The
     * widget sends no timestamps, so the start time is used, offset by a
     * microsecond per row so the opening order survives.
     *
     * @param  array<int, mixed>  $ids
     */
    private function recordViewedKbArticles(Conversation $conversation, array $ids): void
    {
        // Bound the work before touching the database: a forged request must not
        // become a huge whereIn. Only the first 50 visible ids are kept anyway.
        $ids = array_slice(array_values(array_unique(array_map('intval', $ids))), 0, 200);
        if ($ids === []) {
            return;
        }

        $visible = array_flip(
            KbArticle::query()->visibleTo($conversation->inbox, false)->whereIn('id', $ids)->pluck('id')->all(),
        );

        $at = now();
        $rows = [];
        $ids = array_slice(array_values(array_filter($ids, fn ($id) => isset($visible[$id]))), 0, 50);
        foreach ($ids as $i => $id) {
            $rows[$id] = ['viewed_at' => $at->copy()->addMicroseconds($i)->format('Y-m-d H:i:s.u')];
        }

        $conversation->viewedKbArticles()->attach($rows);
    }

    /**
     * Trim, de-duplicate (case-insensitively), drop terms under 2 characters,
     * keep at most 20. The client already does this; the server doesn't trust it.
     *
     * @param  array<int, mixed>  $terms
     * @return list<string>
     */
    private function cleanKbSearches(array $terms): array
    {
        $kept = [];
        foreach ($terms as $term) {
            $term = trim((string) $term);
            if (mb_strlen($term) < 2) {
                continue;
            }
            $kept[mb_strtolower($term)] ??= $term;
        }

        return array_slice(array_values($kept), 0, 20);
    }

    /**
     * Merge any passed meta with normalized custom-field answers. Only fields
     * defined in settings are kept, each stored self-describing (key+label+value)
     * so the transcript stays complete even if the field config changes later.
     *
     * @param  array<string, mixed>  $visitor
     * @return array<string, mixed>|null
     */
    private function buildMeta(Inbox $inbox, array $visitor): ?array
    {
        $meta = $visitor['meta'] ?? [];
        // Only the server's own cleaned copy may land here, never a client-supplied meta key.
        unset($meta['kb_searches']);
        $searches = $this->cleanKbSearches($visitor['kb_searches'] ?? []);
        if ($searches !== []) {
            $meta['kb_searches'] = $searches;
        }
        $answers = $visitor['fields'] ?? [];

        $fields = [];
        $queue = null;

        // The inbox's own pre-chat form, so a per-inbox question is stored
        // with its label instead of being dropped as unknown.
        foreach ($this->preChat->customFieldsFor($inbox) as $field) {
            $key = $field['key'] ?? null;
            if ($key === null) {
                continue;
            }
            $answer = $answers[$key] ?? null;

            // A cascade answer (list of node keys) is resolved to a self-describing
            // path so the transcript + CMS templating stay complete.
            if (($field['type'] ?? 'text') === 'cascade') {
                $path = $this->resolveCascadePath($field['tree'] ?? [], (array) ($answer ?? []));
                if ($path !== []) {
                    $fields[] = [
                        'key' => $key,
                        'label' => $field['label'] ?? $key,
                        'value' => implode(' / ', array_column($path, 'label')),
                        'path' => $path,
                    ];

                    // Deepest wins: a leaf's queue overrides the branch it sits
                    // in, so a tree can route broadly and refine where needed.
                    // First cascade field that names one decides.
                    $queue ??= collect($path)->pluck('queue')->filter()->last();
                }

                continue;
            }

            if ($answer !== null && $answer !== '') {
                $fields[] = ['key' => $key, 'label' => $field['label'] ?? $key, 'value' => $answer];
            }
        }

        if ($fields !== []) {
            $meta['fields'] = $fields;
        }

        // Read by MitelOpenMediaProvider when it creates the work item.
        if ($queue !== null) {
            $meta['routed_queue'] = $queue;
        }

        return $meta === [] ? null : $meta;
    }

    /**
     * Walk a cascade tree following the selected keys, collecting each level's
     * {key,label}. Stops at the first key that doesn't match.
     *
     * @param  list<array<string, mixed>>  $nodes
     * @param  list<string>  $path
     * @return list<array{key: string, label: string}>
     */
    private function resolveCascadePath(array $nodes, array $path): array
    {
        $resolved = [];
        $current = $nodes;

        foreach ($path as $selectedKey) {
            $node = collect($current)->firstWhere('key', $selectedKey);
            if ($node === null) {
                break;
            }
            $resolved[] = array_filter([
                'key' => $node['key'],
                'label' => $node['label'],
                // A node may name the MiCC queue its branch belongs to.
                'queue' => $node['queue'] ?? null,
            ], fn (mixed $value) => $value !== null);
            $current = $node['children'] ?? [];
        }

        return $resolved;
    }

    /**
     * @param  list<UploadedFile>  $files
     */
    private function appendMessage(
        Conversation $conversation,
        SenderType $senderType,
        string $body,
        ?Agent $agent = null,
        ?array $meta = null,
        array $files = [],
        bool $bumpActivity = true,
        array $storedFiles = [],
    ): Message {
        $message = $conversation->messages()->create([
            'sender_type' => $senderType,
            'agent_id' => $agent?->id,
            'body' => $body,
            'meta' => $meta,
        ]);

        // Store any files and attach them BEFORE broadcasting, so the realtime
        // payload and the transcript both carry the attachments.
        foreach ($files as $file) {
            $disk = (string) config('attachments.disk');
            $path = $file->store('attachments/'.$conversation->uuid, $disk);

            $message->attachments()->create([
                'uuid' => (string) Str::uuid(),
                'disk' => $disk,
                'path' => $path,
                'name' => $file->getClientOriginalName(),
                'mime_type' => $file->getMimeType() ?? $file->getClientMimeType(),
                'size' => $file->getSize(),
            ]);
        }

        // Files already on disk (e.g. a copied KB document): attach as given.
        foreach ($storedFiles as $stored) {
            $message->attachments()->create([
                'uuid' => (string) Str::uuid(),
                'disk' => $stored['disk'],
                'path' => $stored['path'],
                'name' => $stored['name'],
                'mime_type' => $stored['mime_type'],
                'size' => $stored['size'],
            ]);
        }

        if ($files !== [] || $storedFiles !== []) {
            $message->load('attachments');
        }

        // Internal notes don't count as conversation activity (they must not
        // reorder queues or reset idle timers), so skip the activity bump.
        if ($bumpActivity) {
            $conversation->forceFill(['last_activity_at' => now()])->save();
        }

        broadcast(new MessageSent($message));
        $this->maybeAutoTranslate($message);

        return $message;
    }

    private function maybeAutoTranslate(Message $message): void
    {
        if (
            config('translation.enabled')
            && config('translation.method') === 'auto'
            && in_array($message->sender_type, [SenderType::Visitor, SenderType::Agent], true)
        ) {
            \App\Jobs\TranslateMessageJob::dispatch($message);
        }
    }

    private function payload(Conversation $conversation): array
    {
        return ConversationResource::make(
            $conversation->loadMissing(['inbox', 'assignedAgent', 'team'])
        )->resolve();
    }
}
