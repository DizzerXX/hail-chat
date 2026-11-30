<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class KbQuery extends Model
{
    /** @use HasFactory<\Database\Factories\KbQueryFactory> */
    use HasFactory;

    public const UPDATED_AT = null;

    protected $fillable = [
        'conversation_id',
        'query_text',
        'language',
        'matched_kb_article_id',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(Conversation::class);
    }

    public function matchedArticle(): BelongsTo
    {
        return $this->belongsTo(KbArticle::class, 'matched_kb_article_id');
    }

    public function isMiss(): bool
    {
        return $this->matched_kb_article_id === null;
    }
}
