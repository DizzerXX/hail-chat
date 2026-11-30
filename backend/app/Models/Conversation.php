<?php

namespace App\Models;

use App\Enums\ConversationStatus;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class Conversation extends Model
{
    /** @use HasFactory<\Database\Factories\ConversationFactory> */
    use HasFactory;
    use SoftDeletes;

    protected $fillable = [
        'inbox_id',
        'contact_id',
        'deleted_by',
        'status',
        'language',
        'visitor_name',
        'visitor_email',
        'visitor_phone',
        'assigned_agent_id',
        'team_id',
        'external_work_item_id',
        'external_state',
        'meta',
        'last_activity_at',
        'visitor_left_at',
        'accepted_at',
        'closed_at',
    ];

    protected static function booted(): void
    {
        static::creating(function (Conversation $conversation) {
            $conversation->uuid ??= (string) Str::orderedUuid();
        });
    }

    protected function casts(): array
    {
        return [
            'status' => ConversationStatus::class,
            'meta' => 'array',
            'last_activity_at' => 'datetime',
            'visitor_left_at' => 'datetime',
            'accepted_at' => 'datetime',
            'closed_at' => 'datetime',
        ];
    }

    public function getRouteKeyName(): string
    {
        return 'uuid';
    }

    public function inbox(): BelongsTo
    {
        return $this->belongsTo(Inbox::class);
    }

    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class);
    }

    public function assignedAgent(): BelongsTo
    {
        return $this->belongsTo(Agent::class, 'assigned_agent_id');
    }

    public function team(): BelongsTo
    {
        return $this->belongsTo(Team::class);
    }

    /**
     * Ordered by id, which is insertion order. Without it Postgres returns heap
     * order, so updating a message (a translation writing to meta rewrites the
     * tuple) moved it to the bottom of the transcript on the next load.
     */
    /**
     * Limit to conversations in inboxes the agent's teams hold. Inbox access is
     * separate from team_id, which routes and assigns the conversation.
     */
    public function scopeInAgentInboxes(Builder $query, Agent $agent): Builder
    {
        return $query->whereIn('inbox_id', $agent->workableInboxIds());
    }

    public function messages(): HasMany
    {
        return $this->hasMany(Message::class)->orderBy('id');
    }

    public function kbQueries(): HasMany
    {
        return $this->hasMany(KbQuery::class);
    }

    /** articles the visitor opened on the widget before chatting, in the order they were opened. */
    public function viewedKbArticles(): BelongsToMany
    {
        return $this->belongsToMany(KbArticle::class, 'conversation_kb_views')
            ->withPivot('viewed_at')
            ->orderBy('conversation_kb_views.viewed_at');
    }

    /** Handling audit trail (accepted / transferred / abandoned / closed …). */
    public function events(): HasMany
    {
        return $this->hasMany(ConversationEvent::class)->orderBy('id');
    }

    /** The admin who moved this conversation to the recycle bin (null = the retention sweep). */
    public function deletedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'deleted_by');
    }

    /**
     * Append an entry to the handling audit trail. Agent-facing only (never
     * surfaced on the public API); display names are captured at event time so
     * the log survives an agent being renamed or removed.
     *
     * @param  array<string, mixed>  $detail
     */
    public function recordEvent(string $type, ?string $actorType = null, ?string $actorName = null, array $detail = []): void
    {
        $this->events()->create([
            'type' => $type,
            'actor_type' => $actorType,
            'actor_name' => $actorName,
            'detail' => $detail === [] ? null : $detail,
        ]);
    }
}
