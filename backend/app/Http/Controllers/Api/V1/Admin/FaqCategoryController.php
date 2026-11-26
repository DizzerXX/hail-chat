<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\FaqCategoryRequest;
use App\Models\FaqCategory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;

class FaqCategoryController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json([
            'data' => FaqCategory::query()->orderBy('position')->orderBy('id')->get()
                ->map(fn (FaqCategory $category) => $this->payload($category)),
        ]);
    }

    public function store(FaqCategoryRequest $request): JsonResponse
    {
        $category = FaqCategory::create($this->attributes($request));

        return response()->json(['data' => $this->payload($category)], 201);
    }

    public function update(FaqCategoryRequest $request, FaqCategory $faqCategory): JsonResponse
    {
        $faqCategory->update($this->attributes($request));

        return response()->json(['data' => $this->payload($faqCategory)]);
    }

    public function destroy(FaqCategory $faqCategory): Response
    {
        // Groups keep existing: the FK nulls their category_id.
        $faqCategory->delete();

        return response()->noContent();
    }

    /**
     * @return array{names: array<string, string>, position: int}
     */
    private function attributes(FaqCategoryRequest $request): array
    {
        return [
            'names' => array_filter($request->validated('names'), fn ($name) => filled($name)),
            'position' => $request->validated('position') ?? 0,
        ];
    }

    /**
     * @return array{id: int, names: array<string, string>, position: int}
     */
    private function payload(FaqCategory $category): array
    {
        return [
            'id' => $category->id,
            'names' => $category->names,
            'position' => $category->position,
        ];
    }
}
