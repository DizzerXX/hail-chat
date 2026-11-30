<?php

namespace App\Http\Requests\Admin;

use App\Enums\KbArticleStatus;
use App\Enums\KbAudience;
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
            'slug' => [
                'nullable', 'string', 'alpha_dash', 'max:120',
                Rule::unique('kb_article_groups', 'slug')->ignore($this->route('translationGroup'), 'translation_group'),
            ],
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
}
