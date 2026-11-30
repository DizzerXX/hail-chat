<?php

/*
 * Reverse proxies whose X-Forwarded-* headers are believed. Read per request by
 * Illuminate\Http\Middleware\TrustProxies, so it works with config:cache.
 * Empty/unset: trust none. '*': trust any caller. Otherwise a comma-separated
 * list of IPs/CIDRs (the middleware trims each entry).
 */
return [
    'proxies' => env('TRUSTED_PROXIES') ?: null,
];
