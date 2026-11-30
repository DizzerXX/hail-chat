<?php

namespace Database\Factories;

use App\Models\KbArticle;
use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends \Illuminate\Database\Eloquent\Factories\Factory<\App\Models\KbQuery>
 */
class KbQueryFactory extends Factory
{
    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'conversation_id' => null,
            'query_text' => fake()->sentence(),
            'language' => 'ms',
            'matched_kb_article_id' => null,
        ];
    }

    public function matched(): static
    {
        return $this->state(fn (array $attributes) => [
            'matched_kb_article_id' => KbArticle::factory(),
        ]);
    }
}
