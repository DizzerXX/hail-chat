<?php

namespace App\Http\Resources;

use App\Enums\ConversationStatus;
use App\Services\CmsUrlResolver;
use App\Services\ConversationService;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

class ConversationResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'uuid' => $this->uuid,
            'status' => $this->status,
            'language' => $this->language,
            'visitor' => [
                'name' => $this->visitor_name,
                'email' => $this->visitor_email,
                'phone' => $this->visitor_phone,
            ],
            'inbox' => $this->whenLoaded('inbox', fn () => [
                'id' => $this->inbox->id,
                'slug' => $this->inbox->slug,
                'name' => $this->inbox->name,
                'channel_type' => $this->inbox->channel_type,
                // Agent-facing inbox config; never exposed on the public widget API.
                // The CMS URL is a template resolved against this conversation's
                // details + field answers (case_id, name, category, ...).
                ...($request->user() !== null
                    ? ['cms_url' => app(CmsUrlResolver::class)->resolve(
                        $this->inbox->channel_config['cms_url'] ?? null,
                        $this->resource,
                    )]
                    : []),
            ]),
            'assigned_agent' => $this->whenLoaded('assignedAgent', fn () => $this->assignedAgent === null ? null : [
                'id' => $this->assignedAgent->id,
                'display_name' => $this->assignedAgent->displayName(),
            ]),
            'team' => $this->whenLoaded('team', fn () => $this->team === null ? null : [
                'id' => $this->team->id,
                'name' => $this->team->name,
            ]),
            // Search terms are agent-only (below); never echoed in the public meta.
            'meta' => $this->meta === null ? null : Arr::except($this->meta, ['kb_searches']),
            // Queue position + wait estimate + agent presence, computed only for
            // the widget path (the public controller opts in) so agent list views
            // don't pay for it. Merged so all three appear as top-level fields.
            ...($request->attributes->get('with_queue_position') && $this->status === ConversationStatus::AwaitingAcceptance
                ? app(ConversationService::class)->queueEstimate($this->resource)
                : []),
            'last_activity_at' => $this->last_activity_at,
            'accepted_at' => $this->accepted_at,
            'closed_at' => $this->closed_at,
            'created_at' => $this->created_at,
            'messages' => MessageResource::collection($this->whenLoaded('messages')),
            // Handling audit trail — agent-facing only; the relation is loaded
            // exclusively by the agent conversation endpoint, never the public one.
            // What the visitor read/searched on the KB article screen before chatting —
            // only when the agent single-conversation view opts in, so public
            // routes, webhook payloads and broadcasts never carry them.
            ...($request->attributes->get('agent_conversation_view') ? [
                'viewed_kb_articles' => $this->whenLoaded('viewedKbArticles', fn () => $this->viewedKbArticles
                    ->map(fn ($article) => ['id' => $article->id, 'question' => $article->question, 'answer' => $article->answer])->values()),
                'kb_searches' => $this->meta['kb_searches'] ?? [],
            ] : []),
            'activity' => $this->whenLoaded('events', fn () => $this->events->map(fn ($event) => [
                'type' => $event->type,
                'actor_type' => $event->actor_type,
                'actor_name' => $event->actor_name,
                'detail' => $event->detail,
                'created_at' => $event->created_at,
            ])->values()),
        ];
    }
}
