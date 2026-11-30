<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class KbArticleResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        $document = $this->group?->currentDocument;

        return [
            'id' => $this->id,
            'slug' => $this->group?->slug,
            'audience' => $this->group?->audience,
            'language' => $this->language,
            'question' => $this->question,
            'answer' => $this->answer,
            'category' => $this->group?->category
                ? ['id' => $this->group->category->id, 'name' => $this->group->category->name($this->language)]
                : null,
            'document' => $document === null ? null : [
                'uuid' => $document->uuid,
                'name' => $document->name,
                'size' => $document->size,
            ],
        ];
    }
}
