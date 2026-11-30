<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Lets kb.js running inside an internal tool (a CRM) read agents-only
 * knowledge base content. Only the SHA-256 of the key is stored.
 */
class KbAccessKey extends Model
{
    protected $fillable = ['name', 'key_prefix', 'key_hash', 'allowed_origins', 'last_used_at', 'revoked_at', 'created_by'];

    protected $hidden = ['key_hash'];

    protected function casts(): array
    {
        return [
            'allowed_origins' => 'array',
            'last_used_at' => 'datetime',
            'revoked_at' => 'datetime',
        ];
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /**
     * Lower-case scheme+host[:port] with no trailing slash, or null when the
     * value has a path, query, fragment, credentials or a non-http(s) scheme.
     */
    public static function normaliseOrigin(?string $value): ?string
    {
        $value = trim((string) $value);
        $parts = parse_url($value);

        if ($parts === false || ! isset($parts['scheme'], $parts['host'])) {
            return null;
        }

        $scheme = strtolower($parts['scheme']);

        if (! in_array($scheme, ['http', 'https'], true)
            || array_intersect_key($parts, ['query' => 1, 'fragment' => 1, 'user' => 1, 'pass' => 1]) !== []
            || ! in_array($parts['path'] ?? '', ['', '/'], true)
            || str_contains($value, '?') || str_contains($value, '#')) {
            return null;
        }

        return $scheme.'://'.strtolower($parts['host']).(isset($parts['port']) ? ':'.$parts['port'] : '');
    }
}
