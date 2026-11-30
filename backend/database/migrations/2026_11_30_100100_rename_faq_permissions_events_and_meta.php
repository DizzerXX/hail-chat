<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class () extends Migration {
    private const PERMISSIONS = [
        'faqs.manage' => 'kb.manage',
        'faqs.view' => 'kb.view',
    ];

    private const EVENTS = [
        'faq.missed' => 'kb.missed',
        'faq.document_downloaded' => 'kb.document_downloaded',
    ];

    public function up(): void
    {
        $this->rewrite(self::PERMISSIONS, self::EVENTS, 'faq_searches', 'kb_searches');
    }

    public function down(): void
    {
        $this->rewrite(array_flip(self::PERMISSIONS), array_flip(self::EVENTS), 'kb_searches', 'faq_searches');
    }

    /**
     * Permissions are renamed in place so permission_role rows keep their ids.
     * Event names inside the webhooks.events jsonb list are swapped as strings.
     * The conversations.meta key is moved only where it exists.
     */
    private function rewrite(array $permissions, array $events, string $fromKey, string $toKey): void
    {
        foreach ($permissions as $from => $to) {
            DB::table('permissions')->where('name', $from)->update(['name' => $to]);
        }

        foreach ($events as $from => $to) {
            DB::table('webhooks')
                ->whereRaw('events @> ?::jsonb', [json_encode([$from])])
                ->update(['events' => DB::raw(
                    'replace(events::text, '.DB::getPdo()->quote('"'.$from.'"').', '.DB::getPdo()->quote('"'.$to.'"').')::jsonb'
                )]);

            DB::table('webhook_deliveries')->where('event', $from)->update(['event' => $to]);
        }

        DB::statement(
            'UPDATE conversations SET meta = (meta - ?::text) || jsonb_build_object(?::text, meta -> ?::text) WHERE jsonb_exists(meta, ?::text)',
            [$fromKey, $toKey, $fromKey, $fromKey]
        );
    }
};
