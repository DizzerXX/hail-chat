<?php

namespace App\Http\Requests\Admin;

use Illuminate\Foundation\Http\FormRequest;

class FaqCategoryRequest extends FormRequest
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
            'names' => ['required', 'array'],
            'position' => ['nullable', 'integer', 'min:0', 'max:65535'],
        ];

        foreach (config('tdechat.languages') as $language) {
            $rules["names.$language"] = $language === config('tdechat.default_language')
                ? ['required', 'string', 'max:80']
                : ['nullable', 'string', 'max:80'];
        }

        return $rules;
    }
}
