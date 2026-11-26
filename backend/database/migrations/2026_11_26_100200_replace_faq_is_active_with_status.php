<?php

use App\Models\FaqGroup;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class () extends Migration {
    public function up(): void
    {
        Schema::table('faqs', function (Blueprint $table) {
            $table->string('status', 20)->default('draft');
        });

        DB::table('faqs')->where('is_active', true)->update(['status' => 'approved']);
        DB::table('faqs')->where('is_active', false)->update(['status' => 'draft']);

        FaqGroup::backfillFromFaqs();

        Schema::table('faqs', function (Blueprint $table) {
            $table->dropIndex(['language', 'is_active']);
            $table->dropColumn('is_active');
            $table->index(['language', 'status']);
            $table->foreign('translation_group')
                ->references('translation_group')->on('faq_groups')
                ->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('faqs', function (Blueprint $table) {
            $table->dropForeign(['translation_group']);
            $table->dropIndex(['language', 'status']);
            $table->boolean('is_active')->default(true);
        });

        DB::table('faqs')->where('status', '!=', 'approved')->update(['is_active' => false]);
        DB::table('faqs')->where('status', 'approved')->update(['is_active' => true]);

        Schema::table('faqs', function (Blueprint $table) {
            $table->dropColumn('status');
            $table->index(['language', 'is_active']);
        });
    }
};
