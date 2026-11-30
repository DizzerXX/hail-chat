<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\KbCategoryRequest;
use App\Models\KbCategory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;

class KbCategoryController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json([
            'data' => KbCategory::query()->orderBy('position')->orderBy('id')->get()
                ->map(fn (KbCategory $category) => $this->payload($category)),
        ]);
    }

    public function store(KbCategoryRequest $request): JsonResponse
    {
        $category = KbCategory::create($this->attributes($request));

        return response()->json(['data' => $this->payload($category)], 201);
    }

    public function update(KbCategoryRequest $request, KbCategory $kbCategory): JsonResponse
    {
        $kbCategory->update($this->attributes($request));

        return response()->json(['data' => $this->payload($kbCategory)]);
    }

    public function destroy(KbCategory $kbCategory): Response
    {
        // Groups keep existing: the FK nulls their category_id.
        $kbCategory->delete();

        return response()->noContent();
    }

    /**
     * @return array{names: array<string, string>, position: int}
     */
    private function attributes(KbCategoryRequest $request): array
    {
        return [
            'names' => array_filter($request->validated('names'), fn ($name) => filled($name)),
            'position' => $request->validated('position') ?? 0,
        ];
    }

    /**
     * @return array{id: int, names: array<string, string>, position: int}
     */
    private function payload(KbCategory $category): array
    {
        return [
            'id' => $category->id,
            'names' => $category->names,
            'position' => $category->position,
        ];
    }
}
