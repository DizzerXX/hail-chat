<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\KbDocument;
use App\Models\KbArticleGroup;
use App\Rules\NotInfected;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class KbDocumentController extends Controller
{
    public function index(string $translationGroup): JsonResponse
    {
        $group = $this->group($translationGroup);

        return response()->json([
            'data' => $group->documents()->get()->map(fn (KbDocument $d) => $this->payload($d))->values(),
        ]);
    }

    public function store(Request $request, string $translationGroup): JsonResponse
    {
        $group = $this->group($translationGroup);

        $request->validate([
            'file' => [
                'required',
                'file',
                'max:'.(int) config('attachments.max_kb'),
                'mimes:pdf,doc,docx,xls,xlsx,ppt,pptx,txt,png,jpg,jpeg',
                new NotInfected(),
            ],
        ]);

        $file = $request->file('file');
        $uuid = (string) Str::uuid();
        // The extension comes from the content, never from the client's filename.
        $extension = strtolower($file->guessExtension());
        $disk = config('attachments.disk');
        $path = "kb-documents/{$group->translation_group}/{$uuid}.{$extension}";

        $stored = Storage::disk($disk)->putFileAs(dirname($path), $file, basename($path));

        abort_if($stored === false, 500, 'Could not store the file.');

        try {
            $document = DB::transaction(function () use ($group, $uuid, $disk, $path, $file, $request) {
                // Serialise concurrent uploads for the group so max + 1 is stable.
                KbArticleGroup::whereKey($group->getKey())->lockForUpdate()->first();

                return $group->documents()->create([
                    'uuid' => $uuid,
                    'version' => (int) $group->documents()->max('version') + 1,
                    'disk' => $disk,
                    'path' => $path,
                    'name' => Str::limit(basename(str_replace('\\', '/', $file->getClientOriginalName())), 250, ''),
                    'mime_type' => $file->getMimeType() ?: 'application/octet-stream',
                    'size' => $file->getSize(),
                    'uploaded_by' => $request->user()?->getKey(),
                ]);
            });
        } catch (\Throwable $e) {
            Storage::disk($disk)->delete($path);

            throw $e;
        }

        return response()->json(['data' => $this->payload($document)], 201);
    }

    public function destroy(string $translationGroup, KbDocument $kbDocument): Response
    {
        $group = $this->group($translationGroup);

        abort_unless($kbDocument->kb_article_group_id === $group->getKey(), 404);

        $kbDocument->delete();
        Storage::disk($kbDocument->disk)->delete($kbDocument->path);

        return response()->noContent();
    }

    private function group(string $translationGroup): KbArticleGroup
    {
        return KbArticleGroup::where('translation_group', $translationGroup)->firstOrFail();
    }

    /** @return array<string, mixed> */
    private function payload(KbDocument $document): array
    {
        return [
            'id' => $document->id,
            'uuid' => $document->uuid,
            'version' => $document->version,
            'name' => $document->name,
            'mime_type' => $document->mime_type,
            'size' => $document->size,
            'created_at' => $document->created_at,
        ];
    }
}
