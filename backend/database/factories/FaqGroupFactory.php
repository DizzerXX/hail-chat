<?php

namespace Database\Factories;

use App\Models\FaqGroup;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;

/**
 * @extends \Illuminate\Database\Eloquent\Factories\Factory<\App\Models\FaqGroup>
 */
class FaqGroupFactory extends Factory
{
    /**
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'translation_group' => (string) Str::uuid(),
            'slug' => FaqGroup::uniqueSlug(fake()->unique()->sentence()),
        ];
    }
}
