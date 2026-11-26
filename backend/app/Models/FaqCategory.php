<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class FaqCategory extends Model
{
    /** @use HasFactory<\Database\Factories\FaqCategoryFactory> */
    use HasFactory;

    protected $fillable = ['names', 'position'];

    protected function casts(): array
    {
        return [
            'names' => 'array',
            'position' => 'integer',
        ];
    }

    /** Name in the given language, else the first non-empty name. */
    public function name(string $language): string
    {
        $names = $this->names ?? [];

        if (filled($names[$language] ?? null)) {
            return $names[$language];
        }

        foreach ($names as $name) {
            if (filled($name)) {
                return $name;
            }
        }

        return '';
    }

    public function groups(): HasMany
    {
        return $this->hasMany(FaqGroup::class, 'category_id');
    }
}
