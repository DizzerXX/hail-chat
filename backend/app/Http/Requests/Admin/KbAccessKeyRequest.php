<?php

namespace App\Http\Requests\Admin;

use App\Models\KbAccessKey;
use Illuminate\Foundation\Http\FormRequest;

class KbAccessKeyRequest extends FormRequest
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
        return [
            'name' => ['required', 'string', 'max:100'],
            'allowed_origins' => ['required', 'array', 'min:1', 'max:20'],
            'allowed_origins.*' => [
                'required',
                'string',
                'max:255',
                fn (string $attribute, mixed $value, \Closure $fail) => KbAccessKey::normaliseOrigin(is_string($value) ? $value : null) === null
                    ? $fail('Each origin must be http(s)://host[:port] with no path, query or fragment.')
                    : null,
            ],
        ];
    }

    /** @return list<string> */
    public function origins(): array
    {
        return collect($this->validated('allowed_origins'))
            ->map(fn (string $origin) => KbAccessKey::normaliseOrigin($origin))
            ->unique()->values()->all();
    }
}
