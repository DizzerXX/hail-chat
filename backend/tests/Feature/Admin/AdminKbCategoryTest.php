<?php

namespace Tests\Feature\Admin;

use App\Models\KbArticle;
use App\Models\KbCategory;
use App\Models\KbArticleGroup;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\RolePermissionSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminKbCategoryTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->seed(RolePermissionSeeder::class);
    }

    private function actAs(string $role): void
    {
        Sanctum::actingAs(User::factory()->for(Role::where('name', $role)->first())->create());
    }

    public function test_crud(): void
    {
        $this->actAs('admin');

        $second = $this->postJson('/api/v1/admin/kb/categories', [
            'names' => ['ms' => 'Bil', 'en' => 'Billing'],
            'position' => 2,
        ])->assertCreated()->assertJsonPath('data.names.en', 'Billing');

        $first = $this->postJson('/api/v1/admin/kb/categories', [
            'names' => ['ms' => 'Akaun'],
            'position' => 1,
        ])->assertCreated();

        $list = $this->getJson('/api/v1/admin/kb/categories')->assertOk()->json('data');
        $this->assertSame([$first->json('data.id'), $second->json('data.id')], array_column($list, 'id'));

        $this->putJson('/api/v1/admin/kb/categories/'.$second->json('data.id'), [
            'names' => ['ms' => 'Pengebilan', 'en' => 'Invoices'],
            'position' => 0,
        ])->assertOk()->assertJsonPath('data.names.ms', 'Pengebilan')->assertJsonPath('data.position', 0);

        $this->deleteJson('/api/v1/admin/kb/categories/'.$first->json('data.id'))->assertNoContent();
        $this->assertDatabaseCount('kb_categories', 1);
    }

    public function test_default_language_name_is_required(): void
    {
        $this->actAs('admin');

        $this->postJson('/api/v1/admin/kb/categories', ['names' => ['en' => 'Only English']])
            ->assertUnprocessable()->assertJsonValidationErrors('names.'.config('tdechat.default_language'));

        $this->postJson('/api/v1/admin/kb/categories', ['names' => ['ms' => str_repeat('a', 81)]])
            ->assertUnprocessable()->assertJsonValidationErrors('names.ms');
    }

    public function test_deleting_category_nulls_group_category(): void
    {
        $this->actAs('admin');
        $category = KbCategory::factory()->create();
        $article = KbArticle::factory()->create();
        KbArticleGroup::where('translation_group', $article->translation_group)->update(['category_id' => $category->id]);

        $this->deleteJson("/api/v1/admin/kb/categories/{$category->id}")->assertNoContent();

        $this->assertNull(KbArticleGroup::where('translation_group', $article->translation_group)->value('category_id'));
        $this->assertDatabaseHas('kb_articles', ['id' => $article->id]);
    }

    public function test_agent_without_kb_manage_gets_403(): void
    {
        $this->actAs('agent');

        $this->getJson('/api/v1/admin/kb/categories')->assertForbidden();
        $this->postJson('/api/v1/admin/kb/categories', ['names' => ['ms' => 'X']])->assertForbidden();
    }
}
