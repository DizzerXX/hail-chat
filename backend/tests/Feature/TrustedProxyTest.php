<?php

namespace Tests\Feature;

use App\Models\Inbox;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * TRUSTED_PROXIES feeds config('trustedproxy.proxies'), which the TrustProxies
 * middleware reads on every request, so tests set that config value. Requests
 * run the real middleware stack and the real chat-start limiter.
 */
class TrustedProxyTest extends TestCase
{
    use RefreshDatabase;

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
        config(['trustedproxy.proxies' => '*']);
        $inbox = Inbox::factory()->create(['bot_enabled' => false]);

        foreach (range(1, 10) as $i) {
            $this->startFrom($inbox, '198.51.100.1')->assertCreated();
        }
        $this->startFrom($inbox, '198.51.100.1')->assertStatus(429);

        // Same REMOTE_ADDR, different forwarded client: its own bucket.
        $this->startFrom($inbox, '198.51.100.2')->assertCreated();
    }

    public function test_a_comma_list_with_spaces_trusts_the_listed_proxy(): void
    {
        config(['trustedproxy.proxies' => '10.9.9.9, 127.0.0.1']);
        $inbox = Inbox::factory()->create(['bot_enabled' => false]);

        foreach (range(1, 10) as $i) {
            $this->startFrom($inbox, '198.51.100.1')->assertCreated();
        }
        $this->startFrom($inbox, '198.51.100.2')->assertCreated();
    }

    public function test_a_spoofed_x_forwarded_host_from_a_trusted_proxy_is_ignored(): void
    {
        config(['trustedproxy.proxies' => '*']);
        Route::middleware('api')->get('/__host-probe', fn (\Illuminate\Http\Request $r) => [
            'host' => $r->getHost(),
            'url' => url('/x'),
        ]);

        $response = $this->getJson('/__host-probe', [
            'X-Forwarded-Host' => 'evil.example',
            'X-Forwarded-For' => '198.51.100.1',
        ])->assertOk();

        $this->assertStringNotContainsString('evil.example', $response->json('host').$response->json('url'));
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
