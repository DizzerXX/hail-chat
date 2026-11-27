import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { Faqs } from './faqs';

describe('Faqs', () => {
  it('still lists FAQs and shows an error when categories fail to load', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [Faqs],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
    }).compileComponents();

    const fixture = TestBed.createComponent(Faqs);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    http
      .expectOne((r) => r.url.endsWith('/faq-categories'))
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/faqs')).flush({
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
});
