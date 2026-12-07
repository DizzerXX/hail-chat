import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { KbArticles } from './kb-articles';

describe('KbArticles', () => {
  it('still lists KB articles and shows an error when categories fail to load', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [KbArticles],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
    }).compileComponents();

    const fixture = TestBed.createComponent(KbArticles);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    http
      .expectOne((r) => r.url.endsWith('/kb/categories'))
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles')).flush({
      data: [
        {
          translation_group: 'g-1',
          category: null,
          slug: 'reset',
          inbox_id: null,
          reviewer_notes: null,
          pending_translations: {},
          translations: { ms: null, en: null },
          usage_count: 0,
          updated_at: '2026-07-09T00:00:00Z',
        },
      ],
    });
    await fixture.whenStable();

    const component = fixture.componentInstance as unknown as { groups: () => unknown[] };
    expect(component.groups().length).toBe(1);
    expect(document.body.textContent).toContain('Could not load categories.');
  });

  it('shows the inbox name column and filters by inbox', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [KbArticles],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
    }).compileComponents();

    const fixture = TestBed.createComponent(KbArticles);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const group = (id: string, inbox_id: number | null) => ({
      translation_group: id,
      category: null,
      slug: id,
      inbox_id,
      reviewer_notes: null,
      pending_translations: {},
      translations: { ms: null, en: null },
      usage_count: 0,
      updated_at: '2026-07-09T00:00:00Z',
    });

    http.expectOne((r) => r.url.endsWith('/kb/categories')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/kb/articles/inboxes'))
      .flush({ data: [{ id: 3, name: 'Support', slug: 'support' }] });
    http
      .expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'))
      .flush({ data: [group('g-1', null), group('g-2', 3), group('g-3', 9)] });
    await fixture.whenStable();
    fixture.detectChanges();

    const cells = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('td.mat-column-inbox'),
    ).map((td) => td.textContent?.trim());
    expect(cells).toEqual(['All inboxes', 'Support', 'Inbox #9']);

    const component = fixture.componentInstance as unknown as {
      inboxId: number | null;
      reload: () => Promise<void>;
    };
    component.inboxId = 3;
    const reloading = component.reload();
    const req = http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'));
    expect(req.request.params.get('inbox_id')).toBe('3');
    req.flush({ data: [] });
    await reloading;
  });

  it('shows an Agents only chip on agents rows and filters by audience', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [KbArticles],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
    }).compileComponents();

    const fixture = TestBed.createComponent(KbArticles);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const group = (id: string, audience: 'customer' | 'agents') => ({
      translation_group: id,
      category: null,
      slug: id,
      inbox_id: null,
      audience,
      reviewer_notes: null,
      pending_translations: {},
      translations: { ms: { question: id, answer: 'a', keywords: [], status: 'approved' }, en: null },
      usage_count: 0,
      updated_at: '2026-07-09T00:00:00Z',
    });

    http.expectOne((r) => r.url.endsWith('/kb/categories')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/kb/articles/inboxes')).flush({ data: [] });
    http
      .expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'))
      .flush({ data: [group('g-1', 'customer'), group('g-2', 'agents')] });
    await fixture.whenStable();
    fixture.detectChanges();

    const chips = (fixture.nativeElement as HTMLElement).querySelectorAll('[data-testid="agents-only-chip"]');
    expect(chips.length).toBe(1);
    expect(chips[0].closest('tr')?.textContent).toContain('g-2');

    const component = fixture.componentInstance as unknown as { audience: string | null; reload: () => Promise<void> };
    component.audience = 'agents';
    const reloading = component.reload();
    const req = http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'));
    expect(req.request.params.get('audience')).toBe('agents');
    req.flush({ data: [group('g-2', 'agents')] });
    await reloading;
    fixture.detectChanges();

    const reset = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="reset-filters"]')!;
    expect(reset.disabled).toBe(false);
    reset.click();
    const cleared = http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'));
    expect(cleared.request.params.has('audience')).toBe(false);
    expect(component.audience).toBeNull();
    cleared.flush({ data: [group('g-1', 'customer'), group('g-2', 'agents')] });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(reset.disabled).toBe(true);
  });

  it('shows a Translating chip only on rows with a queued translation', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [KbArticles],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
    }).compileComponents();

    const fixture = TestBed.createComponent(KbArticles);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    const group = (id: string, pending: object) => ({
      translation_group: id,
      category: null,
      slug: id,
      inbox_id: null,
      audience: 'customer',
      reviewer_notes: null,
      pending_translations: pending,
      translations: { ms: { question: id, answer: 'a', keywords: [], status: 'approved' }, en: null },
      usage_count: 0,
      updated_at: '2026-07-09T00:00:00Z',
    });

    http.expectOne((r) => r.url.endsWith('/kb/categories')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/kb/articles/inboxes')).flush({ data: [] });
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles')).flush({
      data: [
        group('g-1', { en: { status: 'queued' } }),
        group('g-2', { en: { status: 'failed', error: 'x' } }),
        group('g-3', {}),
      ],
    });
    await fixture.whenStable();
    fixture.detectChanges();

    const chips = (fixture.nativeElement as HTMLElement).querySelectorAll('[data-testid="translating-chip"]');
    expect(chips.length).toBe(1);
    expect(chips[0].closest('tr')?.textContent).toContain('g-1');
  });
});
