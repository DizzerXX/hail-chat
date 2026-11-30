<?php

namespace Database\Factories;

use App\Models\KbArticleGroup;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;

/**
 * @extends \Illuminate\Database\Eloquent\Factories\Factory<\App\Models\KbArticleGroup>
 */
class KbArticleGroupFactory extends Factory
{
    /**
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'translation_group' => (string) Str::uuid(),
            'slug' => KbArticleGroup::uniqueSlug(fake()->unique()->sentence()),
        ];
    }
}
