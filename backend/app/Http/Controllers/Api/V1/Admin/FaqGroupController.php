<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Contracts\TranslatorInterface;
use App\Enums\FaqStatus;
use App\Exceptions\TranslationException;
use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\FaqGroupRequest;
use App\Models\Faq;
use App\Models\FaqGroup;
use App\Models\Inbox;
use App\Services\Translation\MessageTranslator;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class FaqGroupController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'search' => ['sometimes', 'string', 'max:255'],
            'status' => ['sometimes', Rule::enum(FaqStatus::class)],
            'category_id' => ['sometimes', 'integer'],
            'inbox_id' => ['sometimes', 'integer'],
        ]);

        $groups = Faq::query()
            ->when($validated['search'] ?? null, function ($query, string $search) {
                $matching = Faq::where('question', 'ilike', "%{$search}%")
                    ->orWhere('answer', 'ilike', "%{$search}%")
                    ->select('translation_group');

                $query->whereIn('translation_group', $matching);
            })
            ->when($validated['status'] ?? null, function ($query, string $status) {
                $query->whereIn('translation_group', Faq::where('status', $status)->select('translation_group'));
            })
            ->when($validated['category_id'] ?? null, function ($query, int $category) {
                $query->whereIn('translation_group', FaqGroup::where('category_id', $category)->select('translation_group'));
            })
            ->when($validated['inbox_id'] ?? null, function ($query, int $inbox) {
                $query->whereIn('translation_group', FaqGroup::where('inbox_id', $inbox)->select('translation_group'));
            })
            // Order by the same value the payload reports: the later of the
            // faq's and its group's updated_at, so group-only edits count.
            ->orderByRaw('GREATEST(faqs.updated_at, COALESCE((select faq_groups.updated_at from faq_groups where faq_groups.translation_group = faqs.translation_group), faqs.updated_at)) desc')
            ->limit(1000)
            ->get()
            ->groupBy('translation_group');

        $meta = FaqGroup::with('category')
            ->whereIn('translation_group', $groups->keys())
            ->get()
            ->keyBy('translation_group');

        $groups = $groups
            ->map(fn (Collection $faqs, string $group) => $this->groupPayload($group, $faqs, $meta->get($group)))
            ->values();

        return response()->json(['data' => $groups]);
    }

    /**
     * Inbox choices for the FAQ screens. Deliberately separate from the
     * inboxes.manage admin list so FAQ managers can scope a FAQ.
     */
    public function inboxes(): JsonResponse
    {
        return response()->json([
            'data' => Inbox::where('is_active', true)
                ->orderBy('name')
                ->get(['id', 'name', 'slug']),
        ]);
    }

    public function store(FaqGroupRequest $request): JsonResponse
    {
        $group = (string) Str::uuid();
        $translations = $request->validated('translations');

        DB::transaction(function () use ($request, $group, $translations) {
            // The group row goes in first so the Faq creating hook finds it
            // instead of generating its own slug.
            FaqGroup::create([
                'translation_group' => $group,
                'slug' => $request->validated('slug') ?: FaqGroup::uniqueSlug($this->slugSource($translations)),
                'category_id' => $request->validated('category_id'),
                'inbox_id' => $request->validated('inbox_id'),
                'reviewer_notes' => $request->validated('reviewer_notes'),
            ]);

            $this->upsertTranslations($group, $translations);
        });

        return response()->json(['data' => $this->freshGroup($group)], 201);
    }

    public function update(FaqGroupRequest $request, string $translationGroup): JsonResponse
    {
        abort_unless(
            Faq::where('translation_group', $translationGroup)->exists(),
            404,
        );

        // Transactional so the last-language guard rolls back any deletions.
        DB::transaction(function () use ($request, $translationGroup) {
            $this->updateGroupFields($request, $translationGroup);
            $this->upsertTranslations($translationGroup, $request->validated('translations'));

            abort_if(
                Faq::where('translation_group', $translationGroup)->doesntExist(),
                422,
                'A FAQ must keep at least one language version; delete the group instead.',
            );
        });

        return response()->json(['data' => $this->freshGroup($translationGroup)]);
    }

    /**
     * Machine-translate one language version into the other. The result is
     * always saved as In review; an approved target is never overwritten.
     */
    public function translate(Request $request, TranslatorInterface $translator, MessageTranslator $gate, string $translationGroup): JsonResponse
    {
        $languages = config('tdechat.languages');

        $validated = $request->validate([
            'source' => ['required', 'string', Rule::in($languages)],
            'target' => ['required', 'string', Rule::in($languages), 'different:source'],
        ]);

        abort_unless($gate->enabled(), 503, 'Translation is not configured.');

        $source = Faq::where('translation_group', $translationGroup)->where('language', $validated['source'])->first();

        if ($source === null) {
            throw ValidationException::withMessages(['source' => 'There is no version in the source language to translate.']);
        }

        $existing = Faq::where('translation_group', $translationGroup)->where('language', $validated['target'])->first();

        abort_if(
            $existing?->status === FaqStatus::Approved,
            409,
            'The target version is approved. Change its status first to replace it with a machine translation.',
        );

        // Every translation call happens before any write.
        try {
            $translate = fn (string $text): string => $translator->translate($text, $validated['source'], $validated['target']);

            $question = $translate($source->question);
            $answer = $translate($source->answer);
            $keywords = collect($source->keywords ?? [])
                ->map(fn ($keyword) => trim((string) $keyword))
                ->filter()
                ->take(20)
                ->map($translate)
                ->map(fn (string $keyword) => trim($keyword))
                ->filter()
                ->unique(fn (string $keyword) => mb_strtolower($keyword))
                ->values()
                ->all();
        } catch (TranslationException $exception) {
            abort(502, $exception->getMessage());
        }

        // Same limits as FaqGroupRequest; never truncate, never hit a DB error.
        $this->assertFits('question', $question, 500);
        $this->assertFits('answer', $answer, 10000);
        foreach ($keywords as $keyword) {
            $this->assertFits('keyword', $keyword, 100);
        }

        DB::transaction(function () use ($translationGroup, $validated, $question, $answer, $keywords) {
            // Re-check under a lock: the translator calls take seconds and
            // another admin may have approved the target meanwhile.
            $target = Faq::where('translation_group', $translationGroup)
                ->where('language', $validated['target'])
                ->lockForUpdate()
                ->first();

            abort_if(
                $target?->status === FaqStatus::Approved,
                409,
                'The target version is approved. Change its status first to replace it with a machine translation.',
            );

            Faq::updateOrCreate(
                ['translation_group' => $translationGroup, 'language' => $validated['target']],
                [
                    'question' => $question,
                    'answer' => $answer,
                    'keywords' => $keywords,
                    'status' => FaqStatus::InReview->value,
                ],
            );
        });

        return response()->json(['data' => $this->freshGroup($translationGroup)]);
    }

    private function assertFits(string $field, string $value, int $max): void
    {
        if (trim($value) === '') {
            abort(422, 'Translation returned empty text.');
        }

        if (mb_strlen($value) > $max) {
            abort(422, "Translated {$field} is too long (max {$max}).");
        }
    }

    public function destroy(string $translationGroup): Response
    {
        abort_unless(
            Faq::where('translation_group', $translationGroup)->exists(),
            404,
        );

        $group = FaqGroup::with('documents')->where('translation_group', $translationGroup)->first();

        // Deleting the group row cascades to its faqs and documents, and frees the slug.
        $group?->delete();

        // The rows cascade; the stored files do not.
        foreach ($group?->documents ?? [] as $document) {
            Storage::disk($document->disk)->delete($document->path);
        }

        return response()->noContent();
    }

    /**
     * Only fields present in the request change; an explicit null clears
     * category, inbox and notes. The slug is never blanked.
     */
    private function updateGroupFields(FaqGroupRequest $request, string $translationGroup): void
    {
        $group = FaqGroup::firstOrCreate(
            ['translation_group' => $translationGroup],
            ['slug' => FaqGroup::uniqueSlug(
                $this->slugSource(Faq::where('translation_group', $translationGroup)->get()->keyBy('language')->all())
            )],
        );

        $validated = $request->validated();
        $fields = array_intersect_key($validated, array_flip(['category_id', 'inbox_id', 'reviewer_notes']));

        if (filled($validated['slug'] ?? null)) {
            $fields['slug'] = $validated['slug'];
        }

        $group->update($fields);
    }

    /**
     * Question to derive a slug from: English first, then Malay.
     *
     * @param  array<string, array<string, mixed>|Faq|null>  $translations
     */
    private function slugSource(array $translations): string
    {
        foreach (['en', 'ms'] as $language) {
            $question = data_get($translations, "$language.question");

            if (filled($question)) {
                return $question;
            }
        }

        return 'faq';
    }

    /**
     * Upsert per language: an array upserts the row, an explicit null
     * removes that language version.
     */
    private function upsertTranslations(string $group, array $translations): void
    {
        foreach ($translations as $language => $payload) {
            if (! in_array($language, config('tdechat.languages'), true)) {
                continue;
            }

            if ($payload === null) {
                Faq::where('translation_group', $group)->where('language', $language)->delete();

                continue;
            }

            $existing = Faq::where('translation_group', $group)->where('language', $language)->first();

            Faq::updateOrCreate(
                ['translation_group' => $group, 'language' => $language],
                [
                    'question' => $payload['question'],
                    'answer' => $payload['answer'],
                    'keywords' => $payload['keywords'] ?? [],
                    'status' => $payload['status'] ?? $existing?->status->value ?? FaqStatus::Draft->value,
                ],
            );
        }
    }

    private function freshGroup(string $group): array
    {
        return $this->groupPayload(
            $group,
            Faq::where('translation_group', $group)->get(),
            FaqGroup::with('category')->where('translation_group', $group)->first(),
        );
    }

    /**
     * @param  Collection<int, Faq>  $faqs
     */
    private function groupPayload(string $group, Collection $faqs, ?FaqGroup $meta): array
    {
        return [
            'translation_group' => $group,
            'slug' => $meta?->slug,
            'category' => $meta?->category === null ? null : [
                'id' => $meta->category->id,
                'names' => $meta->category->names,
            ],
            'inbox_id' => $meta?->inbox_id,
            'reviewer_notes' => $meta?->reviewer_notes,
            'translations' => collect(config('tdechat.languages'))
                ->mapWithKeys(function (string $language) use ($faqs) {
                    $faq = $faqs->firstWhere('language', $language);

                    return [$language => $faq === null ? null : [
                        'id' => $faq->id,
                        'question' => $faq->question,
                        'answer' => $faq->answer,
                        'keywords' => $faq->keywords ?? [],
                        'status' => $faq->status->value,
                        'usage_count' => $faq->usage_count,
                    ]];
                }),
            'usage_count' => $faqs->sum('usage_count'),
            'updated_at' => collect([$faqs->max('updated_at'), $meta?->updated_at])->filter()->max(),
        ];
    }
}
