<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\KbAccessKeyRequest;
use App\Models\AuditLog;
use App\Models\KbAccessKey;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Str;

class KbAccessKeyController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json([
            'data' => KbAccessKey::query()->orderByDesc('id')->get()
                ->map(fn (KbAccessKey $key) => $this->payload($key)),
        ]);
    }

    public function store(KbAccessKeyRequest $request): JsonResponse
    {
        $plain = 'kbk_'.Str::random(40);

        $key = KbAccessKey::create([
            'name' => $request->validated('name'),
            'key_prefix' => substr($plain, 0, 8),
            'key_hash' => hash('sha256', $plain),
            'allowed_origins' => $request->origins(),
            'created_by' => $request->user()->id,
        ]);

        AuditLog::record($request->user(), 'kb_access_key.created', $key, "Created knowledge base key {$key->name} ({$key->key_prefix})");

        // The only response that ever carries the plain key.
        return response()->json(['data' => $this->payload($key) + ['key' => $plain]], 201);
    }

    public function destroy(Request $request, KbAccessKey $kbAccessKey): Response
    {
        if ($kbAccessKey->revoked_at === null) {
            $kbAccessKey->update(['revoked_at' => now()]);
            AuditLog::record($request->user(), 'kb_access_key.revoked', $kbAccessKey, "Revoked knowledge base key {$kbAccessKey->name} ({$kbAccessKey->key_prefix})");
        }

        return response()->noContent();
    }

    /**
     * @return array<string, mixed>
     */
    private function payload(KbAccessKey $key): array
    {
        return [
            'id' => $key->id,
            'name' => $key->name,
            'key_prefix' => $key->key_prefix,
            'allowed_origins' => $key->allowed_origins,
            'last_used_at' => $key->last_used_at?->toIso8601String(),
            'revoked_at' => $key->revoked_at?->toIso8601String(),
            'created_at' => $key->created_at?->toIso8601String(),
        ];
    }
}
