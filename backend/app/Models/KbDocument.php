<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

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

    /** The stored file as a nosniff attachment; 404 when the file is gone. */
    public function download(): StreamedResponse
    {
        $disk = Storage::disk($this->disk);

        abort_unless($disk->exists($this->path), 404);

        // Strip control characters, quotes, separators and '%' so the name is safe in a header.
        $safe = trim(preg_replace('/[\x00-\x1F\x7F"\\\\\/%;]+/', '_', $this->name) ?? '');

        return $disk->response($this->path, $safe === '' ? 'document' : $safe, [
            'Content-Type' => $this->mime_type,
            'X-Content-Type-Options' => 'nosniff',
        ], 'attachment');
    }
}
