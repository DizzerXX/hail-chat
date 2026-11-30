<?php

namespace App\Services\Kb;

use App\Models\KbAccessKey;
use Illuminate\Http\Request;

class KbAccessKeyResolver
{
    /**
     * The key behind the X-KB-Key header, or null when no header was sent.
     * A header that does not check out is a 401, never a silent fallback.
     */
    public function resolve(Request $request): ?KbAccessKey
    {
        $plain = $request->header('X-KB-Key');

        if ($plain === null) {
            return null;
        }

        $key = is_string($plain) && $plain !== ''
            ? KbAccessKey::where('key_hash', hash('sha256', $plain))->first()
            : null;

        $origin = KbAccessKey::normaliseOrigin($request->header('Origin'));

        if ($key === null
            || ! hash_equals($key->key_hash, hash('sha256', (string) $plain))
            || $key->revoked_at !== null
            || $origin === null
            || ! in_array($origin, $key->allowed_origins, true)) {
            abort(401, 'Invalid knowledge base key.');
        }

        if ($key->last_used_at === null || $key->last_used_at->lt(now()->subSeconds(60))) {
            $key->forceFill(['last_used_at' => now()])->save();
        }

        return $key;
    }
}
