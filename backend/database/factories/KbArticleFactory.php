<?php

namespace Database\Factories;

use App\Enums\KbArticleStatus;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;

/**
 * @extends \Illuminate\Database\Eloquent\Factories\Factory<\App\Models\KbArticle>
 */
class KbArticleFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'translation_group' => (string) Str::uuid(),
            'language' => 'ms',
            'question' => fake()->sentence().'?',
            'answer' => fake()->paragraph(),
            'keywords' => fake()->words(3),
            'status' => KbArticleStatus::Approved,
            'usage_count' => 0,
        ];
    }

    public function draft(): static
    {
        return $this->state(fn (array $attributes) => [
            'status' => KbArticleStatus::Draft,
        ]);
    }

    public function english(): static
    {
        return $this->state(fn (array $attributes) => [
            'language' => 'en',
        ]);
    }

    public function inGroup(string $translationGroup): static
    {
        return $this->state(fn (array $attributes) => [
            'translation_group' => $translationGroup,
        ]);
    }
}
