<?php

namespace App\Http\Controllers\Api\V1\Public;

use App\Enums\KbAudience;
use App\Enums\WebhookEvent;
use App\Http\Controllers\Controller;
use App\Models\KbArticle;
use App\Models\KbDocument;
use App\Services\Kb\KbAccessKeyResolver;
use App\Services\Webhooks\WebhookDispatcher;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

class KbDocumentController extends Controller
{
    /**
     * Download the current document of an approved KB article. Older versions and
     * documents of groups with no approved row are 404 like any unknown uuid.
     */
    public function show(Request $request, KbDocument $kbDocument, WebhookDispatcher $webhooks, KbAccessKeyResolver $keys): StreamedResponse
    {
        $group = $kbDocument->group()->with('inbox')->firstOrFail();
        $keyed = $keys->resolve($request) !== null;

        abort_unless(
            $group->currentDocument()->value('id') === $kbDocument->id
                && ($keyed || $group->audience === KbAudience::Customer->value)
                && KbArticle::approved()->where('translation_group', $group->translation_group)->exists(),
            404,
        );

        $disk = Storage::disk($kbDocument->disk);

        abort_unless($disk->exists($kbDocument->path), 404);

        // The file is served every time; the webhook fires once per IP and
        // document per 10 minutes, and never for HEAD probes or keyed
        // (internal CRM) downloads.
        if (
            ! $keyed
            && ! $request->isMethod('HEAD')
            && Cache::add('kbdl:'.sha1((string) $request->ip()).":{$kbDocument->uuid}", 1, 600)
        ) {
            $webhooks->dispatch(WebhookEvent::KbDocumentDownloaded, [
                'document' => $kbDocument->uuid,
                'version' => $kbDocument->version,
                'kb_article_group' => $group->slug,
                'name' => $kbDocument->name,
            ], $group->inbox);
        }

        return $disk->response($kbDocument->path, $this->headerName($kbDocument->name), [
            'Content-Type' => $kbDocument->mime_type,
            'X-Content-Type-Options' => 'nosniff',
        ], 'attachment');
    }

    /** Strip control characters, quotes, separators and '%' so the name is safe in a header. */
    private function headerName(string $name): string
    {
        $safe = trim(preg_replace('/[\x00-\x1F\x7F"\\\\\/%;]+/', '_', $name) ?? '');

        return $safe === '' ? 'document' : $safe;
    }
}
