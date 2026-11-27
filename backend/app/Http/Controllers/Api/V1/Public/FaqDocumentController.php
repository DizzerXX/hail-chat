<?php

namespace App\Http\Controllers\Api\V1\Public;

use App\Enums\WebhookEvent;
use App\Http\Controllers\Controller;
use App\Models\Faq;
use App\Models\FaqDocument;
use App\Services\Webhooks\WebhookDispatcher;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\StreamedResponse;

class FaqDocumentController extends Controller
{
    /**
     * Download the current document of an approved FAQ. Older versions and
     * documents of groups with no approved row are 404 like any unknown uuid.
     */
    public function show(Request $request, FaqDocument $faqDocument, WebhookDispatcher $webhooks): StreamedResponse
    {
        $group = $faqDocument->group()->with('inbox')->firstOrFail();

        abort_unless(
            $group->currentDocument()->value('id') === $faqDocument->id
                && Faq::approved()->where('translation_group', $group->translation_group)->exists(),
            404,
        );

        $disk = Storage::disk($faqDocument->disk);

        abort_unless($disk->exists($faqDocument->path), 404);

        // The file is served every time; the webhook fires once per IP and
        // document per 10 minutes, and never for HEAD probes.
        if (
            ! $request->isMethod('HEAD')
            && Cache::add('faqdl:'.sha1((string) $request->ip()).":{$faqDocument->uuid}", 1, 600)
        ) {
            $webhooks->dispatch(WebhookEvent::FaqDocumentDownloaded, [
                'document' => $faqDocument->uuid,
                'version' => $faqDocument->version,
                'faq_group' => $group->slug,
                'name' => $faqDocument->name,
            ], $group->inbox);
        }

        return $disk->response($faqDocument->path, $this->headerName($faqDocument->name), [
            'Content-Type' => $faqDocument->mime_type,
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
