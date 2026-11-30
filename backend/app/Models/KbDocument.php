<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One uploaded version of the document attached to an KB article group. The highest
 * version of a group is the current one; its `uuid` is the public download key.
 */
class KbDocument extends Model
{
    protected $fillable = [
        'uuid',
        'kb_article_group_id',
        'version',
        'disk',
        'path',
        'name',
        'mime_type',
        'size',
        'uploaded_by',
    ];

    protected function casts(): array
    {
        return [
            'version' => 'integer',
            'size' => 'integer',
        ];
    }

    public function group(): BelongsTo
    {
        return $this->belongsTo(KbArticleGroup::class, 'kb_article_group_id');
    }

    public function uploader(): BelongsTo
    {
        return $this->belongsTo(User::class, 'uploaded_by');
    }
}
