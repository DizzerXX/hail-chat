import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { Conversation, PublicFaq } from '../../core/api-types';
import { KbTab } from './kb-tab';

const faq = (id: number, question: string, category: PublicFaq['category'] = null): PublicFaq => ({
  id,
  language: 'en',
  question,
  answer: `Answer ${id}`,
  slug: `faq-${id}`,
  category,
});

const conversation = (extra: Partial<Conversation> = {}): Conversation =>
  ({
    uuid: 'abc',
    language: 'en',
    inbox: { id: 7, slug: 'support', name: 'Support' },
    ...extra,
  }) as Conversation;

async function setup(
  conv: Conversation,
  opts: { canInsert?: boolean; active?: boolean } = {},
): Promise<{ fixture: ComponentFixture<KbTab>; http: HttpTestingController }> {
  await TestBed.configureTestingModule({
    imports: [KbTab],
    providers: [provideHttpClient(), provideHttpClientTesting(), provideAnimationsAsync()],
  }).compileComponents();
  const fixture = TestBed.createComponent(KbTab);
  fixture.componentRef.setInput('conversation', conv);
  fixture.componentRef.setInput('canInsert', opts.canInsert ?? true);
  fixture.componentRef.setInput('active', opts.active ?? true);
  const http = TestBed.inject(HttpTestingController);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, http };
}

async function settle(fixture: ComponentFixture<KbTab>): Promise<void> {
  await TestBed.inject(ApplicationRef).whenStable();
  fixture.detectChanges();
}

const el = (fixture: ComponentFixture<KbTab>): HTMLElement => fixture.nativeElement as HTMLElement;

describe('KbTab', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.inject(HttpTestingController).verify();
  });

  it('shows visitor-read section only when viewed_faqs present', async () => {
    const { fixture, http } = await setup(
      conversation({ viewed_faqs: [{ id: 5, question: 'How do I reset?' }] }),
    );
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/agent/faqs')).flush({ data: [] });
    await settle(fixture);
    expect(el(fixture).textContent).toContain('Visitor read');
    expect(el(fixture).textContent).toContain('How do I reset?');

    fixture.componentRef.setInput('conversation', conversation({ uuid: 'other', viewed_faqs: [] }));
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/other/faq-suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/agent/faqs')).flush({ data: [] });
    await settle(fixture);
    expect(el(fixture).textContent).not.toContain('Visitor read');
    expect(el(fixture).textContent).not.toContain('Visitor searched');
  });

  it('searched chip runs the term in the KB search', async () => {
    const { fixture, http } = await setup(conversation({ faq_searches: ['refund'] }));
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/agent/faqs')).flush({ data: [] });
    await settle(fixture);

    (el(fixture).querySelector('[data-testid="searched-chip"]') as HTMLElement).click();
    const req = http.expectOne((r) => r.url.endsWith('/agent/faqs'));
    expect(req.request.params.get('search')).toBe('refund');
    expect(req.request.params.get('language')).toBe('en');
    expect(req.request.params.get('inbox_id')).toBe('7');
    req.flush({ data: [faq(1, 'Refund policy')] });
    await settle(fixture);
    expect((el(fixture).querySelector('input') as HTMLInputElement).value).toBe('refund');
    expect(el(fixture).textContent).toContain('Refund policy');
  });

  it('insert emits answer and calls kbUsed, even when kbUsed fails', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/agent/faqs')).flush({ data: [faq(1, 'Q one')] });
    await settle(fixture);
    const emitted: string[] = [];
    fixture.componentInstance.insert.subscribe((t) => emitted.push(t));

    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="insert"]') as HTMLElement).click();
    http
      .expectOne((r) => r.method === 'POST' && r.url.endsWith('/agent/faqs/1/used'))
      .flush(null, { status: 500, statusText: 'Server Error' });
    expect(emitted).toEqual(['Answer 1']);
  });

  it('insert disabled when canInsert is false', async () => {
    const { fixture, http } = await setup(conversation(), { canInsert: false });
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/agent/faqs')).flush({ data: [faq(1, 'Q one')] });
    await settle(fixture);
    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();
    const button = el(fixture).querySelector('[data-testid="insert"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('search debounces and passes category_id', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/agent/faqs'))
      .flush({
        data: [faq(1, 'A', { id: 3, name: 'Billing' }), faq(2, 'B', { id: 4, name: 'Tech' }), faq(3, 'C', { id: 3, name: 'Billing' })],
      });
    await settle(fixture);
    const chips = [...el(fixture).querySelectorAll('[data-testid="category-chip"]')].map(
      (c) => c.textContent?.trim(),
    );
    expect(chips).toEqual(['All', 'Billing', 'Tech']);

    vi.useFakeTimers();
    const input = el(fixture).querySelector('input') as HTMLInputElement;
    input.value = '  pass ';
    input.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(299);
    http.expectNone((r) => r.url.endsWith('/agent/faqs'));
    vi.advanceTimersByTime(1);
    const searched = http.expectOne((r) => r.url.endsWith('/agent/faqs'));
    expect(searched.request.params.get('search')).toBe('pass');
    searched.flush({ data: [] });
    vi.useRealTimers();

    (el(fixture).querySelectorAll('[data-testid="category-chip"]')[2] as HTMLElement).click();
    const byCategory = http.expectOne((r) => r.url.endsWith('/agent/faqs'));
    expect(byCategory.request.params.get('category_id')).toBe('4');
    expect(byCategory.request.params.get('search')).toBe('pass');
    byCategory.flush({ data: [] });
  });

  it('hint counts viewed, searched and suggested; shows a message on 403', async () => {
    const { fixture, http } = await setup(
      conversation({ viewed_faqs: [{ id: 5, question: 'Q' }], faq_searches: ['a', 'b'] }),
    );
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [faq(9, 'S')] });
    http
      .expectOne((r) => r.url.endsWith('/agent/faqs'))
      .flush({ message: 'no' }, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    expect(fixture.componentInstance.hint()).toBe(4);
    expect(el(fixture).textContent).toContain('do not have access');
  });

  it('destroy clears a pending debounce so no search request is sent', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/faq-suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/agent/faqs')).flush({ data: [] });
    await settle(fixture);

    vi.useFakeTimers();
    const input = el(fixture).querySelector('input') as HTMLInputElement;
    input.value = 'late';
    input.dispatchEvent(new Event('input'));
    fixture.destroy();
    vi.advanceTimersByTime(1000);
    http.expectNone((r) => r.url.endsWith('/agent/faqs'));
  });
});
