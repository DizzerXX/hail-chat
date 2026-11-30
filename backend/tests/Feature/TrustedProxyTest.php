<?php

namespace Tests\Feature;

use App\Models\Inbox;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Middleware\TrustProxies;
use Tests\TestCase;

/**
 * bootstrap/app.php reads TRUSTED_PROXIES once at boot and hands it to
 * TrustProxies::at(). A test cannot re-boot that per case, so it sets the same
 * static the bootstrap sets, and clears it afterwards. The request still runs
 * the real middleware stack and the real chat-start limiter.
 */
class TrustedProxyTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        TrustProxies::flushState();

        parent::tearDown();
    }

    private function startFrom(Inbox $inbox, string $clientIp)
    {
        return $this->postJson(
            "/api/v1/public/inboxes/{$inbox->slug}/conversations",
            ['message' => 'hello', 'meta' => []],
            ['X-Forwarded-For' => $clientIp],
        );
    }

    public function test_with_trusted_proxies_set_x_forwarded_for_splits_the_chat_start_limit_per_client(): void
    {
        TrustProxies::at('*');
        $inbox = Inbox::factory()->create(['bot_enabled' => false]);

        foreach (range(1, 10) as $i) {
            $this->startFrom($inbox, '198.51.100.1')->assertCreated();
        }
        $this->startFrom($inbox, '198.51.100.1')->assertStatus(429);

        // Same REMOTE_ADDR, different forwarded client: its own bucket.
        $this->startFrom($inbox, '198.51.100.2')->assertCreated();
    }

    public function test_with_trusted_proxies_empty_x_forwarded_for_is_ignored(): void
    {
        $inbox = Inbox::factory()->create(['bot_enabled' => false]);

        foreach (range(1, 10) as $i) {
            $this->startFrom($inbox, '198.51.100.1')->assertCreated();
        }

        // A spoofed different client does not get a fresh bucket.
        $this->startFrom($inbox, '198.51.100.2')->assertStatus(429);
    }
}
