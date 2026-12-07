<?php

namespace App\Http\Requests\Admin;

use App\Enums\KbArticleStatus;
use App\Enums\KbAudience;
use App\Models\KbArticle;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class KbArticleGroupRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        $rules = [
            'category_id' => ['nullable', 'integer', Rule::exists('kb_categories', 'id')],
            'inbox_id' => ['nullable', 'integer', Rule::exists('inboxes', 'id')],
            'audience' => [$this->route('translationGroup') === null ? 'required' : 'sometimes', Rule::enum(KbAudience::class)],
            'reviewer_notes' => ['nullable', 'string', 'max:5000'],
            'translations' => ['required', 'array'],
        ];

        foreach (config('tdechat.languages') as $language) {
            $rules["translations.$language"] = ['sometimes', 'nullable', 'array'];
            $rules["translations.$language.question"] = ["required_with:translations.$language", 'string', 'max:500'];
            $rules["translations.$language.answer"] = ["required_with:translations.$language", 'string', 'max:10000'];
            $rules["translations.$language.keywords"] = ['nullable', 'array', 'max:20'];
            $rules["translations.$language.keywords.*"] = ['string', 'max:100'];
            $rules["translations.$language.status"] = ['nullable', Rule::enum(KbArticleStatus::class)];
        }

        return $rules;
    }

    public function after(): array
    {
        return [
            function (Validator $validator) {
                $this->validateStatusFlow($validator);
            },
            function (Validator $validator) {
                // Updates may carry only deletions (language => null); the
                // controller guards against removing the last version.
                if ($this->route('translationGroup') !== null) {
                    return;
                }

                $translations = collect($this->input('translations', []))
                    ->only(config('tdechat.languages'))
                    ->filter(fn ($value) => $value !== null);

                if ($translations->isEmpty()) {
                    $validator->errors()->add('translations', 'At least one language version is required.');
                }
            },
        ];
    }

    /**
     * Each language version moves through the review flow: a new version
     * starts as Draft or In review, and later saves may only make the moves
     * KbArticleStatus::allowedFrom() lists for its current status.
     */
    private function validateStatusFlow(Validator $validator): void
    {
        $group = $this->route('translationGroup');
        $current = $group === null
            ? collect()
            : KbArticle::where('translation_group', $group)->pluck('status', 'language');

        foreach (config('tdechat.languages') as $language) {
            $status = KbArticleStatus::tryFrom((string) $this->input("translations.$language.status"));

            if ($status === null) {
                continue;
            }

            $from = $current->get($language);

            if (! in_array($status, KbArticleStatus::allowedFrom($from), true)) {
                $validator->errors()->add(
                    "translations.$language.status",
                    $from === null
                        ? 'A new version must start as Draft or In review.'
                        : 'This version cannot move from '.$this->statusLabel($from).' to '.$this->statusLabel($status).'.',
                );
            }
        }
    }

    private function statusLabel(KbArticleStatus $status): string
    {
        return match ($status) {
            KbArticleStatus::Draft => 'Draft',
            KbArticleStatus::InReview => 'In review',
            KbArticleStatus::NeedsUpdate => 'Needs update',
            KbArticleStatus::Approved => 'Approved',
        };
    }
}
