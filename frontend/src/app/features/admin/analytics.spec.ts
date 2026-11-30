import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { Analytics } from './analytics';

describe('Analytics', () => {
  it('analytics reads the kb key', async () => {
    TestBed.configureTestingModule({
      imports: [Analytics],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
    });
    const fixture = TestBed.createComponent(Analytics);
    const http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    http.expectOne((r) => r.url.endsWith('/analytics')).flush({
      from: '2026-11-01',
      to: '2026-11-14',
      conversations_per_day: [],
      avg_handle_seconds: null,
      kb: { queries: 8, hits: 6, hit_rate: 0.75 },
      totals: { conversations: 0, closed: 0, abandoned: 0, abandonment_rate: null, active_now: 0, awaiting_now: 0 },
      per_agent: [],
      top_missed_queries: [],
    });
    await TestBed.inject(ApplicationRef).whenStable();
    fixture.detectChanges();

    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain('75%');
    expect(text).toContain('Knowledge Base hit rate (6/8)');
    expect(text).toContain('Feed these into the Knowledge Base');
  });
});
