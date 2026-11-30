<?php

namespace Database\Factories;

use Illuminate\Database\Eloquent\Factories\Factory;

/**
 * @extends \Illuminate\Database\Eloquent\Factories\Factory<\App\Models\KbCategory>
 */
class KbCategoryFactory extends Factory
{
    /**
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'names' => ['ms' => fake()->words(2, true), 'en' => fake()->words(2, true)],
            'position' => 0,
        ];
    }
}
