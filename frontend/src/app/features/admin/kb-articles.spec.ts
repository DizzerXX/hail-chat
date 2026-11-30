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
});
