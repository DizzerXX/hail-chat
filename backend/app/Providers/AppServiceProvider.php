<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->singleton(\App\Services\License\LicenseService::class);
        // CachingTranslator wraps the configured driver to add the two-level
        // text-keyed cache in front of the AI service.
        $this->app->bind(
            \App\Contracts\TranslatorInterface::class,
            \App\Services\Translation\CachingTranslator::class,
        );
        $this->app->bind(\App\Contracts\TranslationDriver::class, fn () => match (config('translation.driver')) {
            'ollama' => new \App\Services\Translation\OllamaTranslator(),
            default => new \App\Services\Translation\HttpTranslator(),
        });
        // Attachment antivirus (clamd); tests bind a fake in its place.
        $this->app->bind(
            \App\Contracts\VirusScanner::class,
            fn () => \App\Services\Antivirus\ClamAvScanner::fromConfig(),
        );
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Conversations bind by uuid; reject malformed ids before Postgres sees them.
        Route::pattern(
            'conversation',
            '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
        );

        RateLimiter::for('api', function (Request $request) {
            return Limit::perMinute(60)->by($request->user()?->id ?: $request->ip());
        });

        RateLimiter::for('chat-start', function (Request $request) {
            return Limit::perMinute(10)->by($request->ip());
        });

        RateLimiter::for('faq-download', function (Request $request) {
            return Limit::perMinute(30)->by($request->ip());
        });

        RateLimiter::for('login', function (Request $request) {
            return Limit::perMinute(10)->by($request->ip());
        });
    }
}
