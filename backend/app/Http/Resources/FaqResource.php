<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class FaqResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'slug' => $this->group?->slug,
            'language' => $this->language,
            'question' => $this->question,
            'answer' => $this->answer,
            'category' => $this->group?->category
                ? ['id' => $this->group->category->id, 'name' => $this->group->category->name($this->language)]
                : null,
        ];
    }
}
