import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { Conversation, PublicKbArticle } from '../../core/api-types';
import { KbTab } from './kb-tab';

const article = (id: number, question: string, category: PublicKbArticle['category'] = null): PublicKbArticle => ({
  id,
  language: 'en',
  question,
  answer: `Answer ${id}`,
  slug: `article-${id}`,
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
    vi.restoreAllMocks();
    vi.useRealTimers();
    TestBed.inject(HttpTestingController).verify();
  });

  it('shows visitor-read section only when viewed_kb_articles present', async () => {
    const { fixture, http } = await setup(
      conversation({ viewed_kb_articles: [{ id: 5, question: 'How do I reset?', answer: 'Use the link.' }] }),
    );
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [] });
    await settle(fixture);
    expect(el(fixture).textContent).toContain('Visitor read');
    expect(el(fixture).textContent).toContain('How do I reset?');

    // Every Visitor read row expands to its answer, even when the list never loaded it.
    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();
    expect(el(fixture).textContent).toContain('Use the link.');

    fixture.componentRef.setInput('conversation', conversation({ uuid: 'other', viewed_kb_articles: [] }));
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/other/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/other/kb/articles')).flush({ data: [] });
    await settle(fixture);
    expect(el(fixture).textContent).not.toContain('Visitor read');
    expect(el(fixture).textContent).not.toContain('Visitor searched');
  });

  it('searched chip runs the term in the KB search', async () => {
    const { fixture, http } = await setup(conversation({ kb_searches: ['refund'] }));
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [] });
    await settle(fixture);

    (el(fixture).querySelector('[data-testid="searched-chip"]') as HTMLElement).click();
    const req = http.expectOne((r) => r.url.endsWith('/abc/kb/articles'));
    expect(req.request.params.get('search')).toBe('refund');
    expect(req.request.params.has('language')).toBe(false);
    expect(req.request.params.has('inbox_id')).toBe(false);
    req.flush({ data: [article(1, 'Refund policy')] });
    await settle(fixture);
    expect((el(fixture).querySelector('input') as HTMLInputElement).value).toBe('refund');
    expect(el(fixture).textContent).toContain('Refund policy');
  });

  it('insert emits answer and calls kbUsed, even when kbUsed fails', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [article(1, 'Q one')] });
    await settle(fixture);
    const emitted: string[] = [];
    fixture.componentInstance.insert.subscribe((t) => emitted.push(t));

    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="insert"]') as HTMLElement).click();
    http
      .expectOne((r) => r.method === 'POST' && r.url.endsWith('/abc/kb/articles/1/used'))
      .flush(null, { status: 500, statusText: 'Server Error' });
    expect(emitted).toEqual(['Answer 1']);
  });

  it('insert disabled when canInsert is false', async () => {
    const { fixture, http } = await setup(conversation(), { canInsert: false });
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [article(1, 'Q one')] });
    await settle(fixture);
    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();
    const button = el(fixture).querySelector('[data-testid="insert"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('search debounces and passes category_id', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({
        data: [article(1, 'A', { id: 3, name: 'Billing' }), article(2, 'B', { id: 4, name: 'Tech' }), article(3, 'C', { id: 3, name: 'Billing' })],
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
    http.expectNone((r) => r.url.endsWith('/abc/kb/articles'));
    vi.advanceTimersByTime(1);
    const searched = http.expectOne((r) => r.url.endsWith('/abc/kb/articles'));
    expect(searched.request.params.get('search')).toBe('pass');
    searched.flush({ data: [] });
    vi.useRealTimers();

    (el(fixture).querySelectorAll('[data-testid="category-chip"]')[2] as HTMLElement).click();
    const byCategory = http.expectOne((r) => r.url.endsWith('/abc/kb/articles'));
    expect(byCategory.request.params.get('category_id')).toBe('4');
    expect(byCategory.request.params.get('search')).toBe('pass');
    byCategory.flush({ data: [] });
  });

  it('hint counts viewed, searched and suggested; shows a message on 403', async () => {
    const { fixture, http } = await setup(
      conversation({ viewed_kb_articles: [{ id: 5, question: 'Q', answer: 'A' }], kb_searches: ['a', 'b'] }),
    );
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [article(9, 'S')] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ message: 'no' }, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    expect(fixture.componentInstance.hint()).toBe(4);
    expect(el(fixture).textContent).toContain('do not have access');
  });

  it('destroy clears a pending debounce so no search request is sent', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [] });
    await settle(fixture);

    vi.useFakeTimers();
    const input = el(fixture).querySelector('input') as HTMLInputElement;
    input.value = 'late';
    input.dispatchEvent(new Event('input'));
    fixture.destroy();
    vi.advanceTimersByTime(1000);
    http.expectNone((r) => r.url.endsWith('/abc/kb/articles'));
  });

  it('shows category chips even when there is only one category', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ data: [article(1, 'A', { id: 3, name: 'Billing' })] });
    await settle(fixture);
    const chips = [...el(fixture).querySelectorAll('[data-testid="category-chip"]')].map(
      (c) => c.textContent?.trim(),
    );
    expect(chips).toEqual(['All', 'Billing']);
  });

  it('tags articles whose language differs from the conversation', async () => {
    const { fixture, http } = await setup(conversation({ language: 'ms' }));
    http
      .expectOne((r) => r.url.endsWith('/kb/suggestions'))
      .flush({ data: [{ ...article(1, 'Fallback article'), language: 'en' }, { ...article(2, 'Same language'), language: 'ms' }] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ data: [{ ...article(3, 'Result article'), language: 'en' }] });
    await settle(fixture);
    const tags = [...el(fixture).querySelectorAll('[data-testid="lang-tag"]')].map((t) => t.textContent?.trim());
    expect(tags).toEqual(['EN', 'EN']);
    const rows = [...el(fixture).querySelectorAll('.article')];
    expect(rows[1].querySelector('[data-testid="lang-tag"]')).toBeNull();
  });

  it('a failed search clears the previous results and shows the snackbar', async () => {
    const { fixture, http } = await setup(conversation());
    const open = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [article(1, 'Old result')] });
    await settle(fixture);
    expect(el(fixture).textContent).toContain('Old result');

    fixture.componentInstance['searchFor']('new term');
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    expect(el(fixture).textContent).not.toContain('Old result');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('retries the first list load the next time the tab is activated', async () => {
    const { fixture, http } = await setup(conversation(), { active: true });
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    fixture.componentRef.setInput('active', false);
    fixture.detectChanges();
    await settle(fixture);
    http.expectNone((r) => r.url.endsWith('/abc/kb/articles'));

    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();
    await settle(fixture);
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [article(1, 'Now loaded')] });
    await settle(fixture);
    expect(el(fixture).textContent).toContain('Now loaded');

    // Once loaded, re-activating does not refetch.
    fixture.componentRef.setInput('active', false);
    fixture.detectChanges();
    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();
    await settle(fixture);
    http.expectNone((r) => r.url.endsWith('/abc/kb/articles'));
  });

  it('shows the current document link on an expanded article that has one', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({
        data: [
          { ...article(1, 'With doc'), document: { uuid: 'd-uuid', name: 'guide.pdf', size: 10 } },
          article(2, 'No doc'),
        ],
      });
    await settle(fixture);

    expect(el(fixture).querySelector('[data-testid="document-link"]')).toBeNull();

    const toggles = el(fixture).querySelectorAll('[data-testid="article-toggle"]');
    (toggles[0] as HTMLElement).click();
    fixture.detectChanges();
    const link = el(fixture).querySelector('[data-testid="document-link"]') as HTMLElement;
    expect(link.textContent?.trim()).toBe('guide.pdf');
    // Not a public href: agent auth is a Bearer header, so the download goes through the API.
    expect(link.getAttribute('href')).toBeNull();

    (toggles[1] as HTMLElement).click();
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="document-link"]')).toBeNull();
  });

  it('kb tab document link downloads via agent api not public url', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ data: [{ ...article(1, 'With doc'), document: { uuid: 'd-uuid', name: 'guide.pdf', size: 10 } }] });
    await settle(fixture);
    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();

    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:doc');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let download: string | null = null;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      download = this.download;
      expect(this.href).toBe('blob:doc');
    });

    (el(fixture).querySelector('[data-testid="document-link"]') as HTMLElement).click();
    const req = http.expectOne((r) => r.url.endsWith('/agent/conversations/abc/kb/documents/d-uuid'));
    expect(req.request.url).not.toContain('/public/');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x'], { type: 'application/pdf' }));
    await settle(fixture);

    expect(create).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(download).toBe('guide.pdf');
    expect(revoke).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:doc'), { timeout: 2000 });
    vi.restoreAllMocks();
  });

  it('shows the API error when the document download fails', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http
      .expectOne((r) => r.url.endsWith('/abc/kb/articles'))
      .flush({ data: [{ ...article(1, 'With doc'), document: { uuid: 'd-uuid', name: 'guide.pdf', size: 10 } }] });
    await settle(fixture);
    (el(fixture).querySelector('[data-testid="article-toggle"]') as HTMLElement).click();
    fixture.detectChanges();
    const open = vi.spyOn(TestBed.inject(MatSnackBar), 'open');

    (el(fixture).querySelector('[data-testid="document-link"]') as HTMLElement).click();
    http
      .expectOne((r) => r.url.endsWith('/kb/documents/d-uuid'))
      .flush(new Blob([JSON.stringify({ message: 'Document is gone.' })], { type: 'application/json' }), {
        status: 404,
        statusText: 'Not Found',
      });
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('Document is gone.', 'Dismiss', expect.anything()));
  });

  it('tags agents-only articles', async () => {
    const { fixture, http } = await setup(conversation());
    http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
    http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({
      data: [
        { ...article(1, 'Public one'), audience: 'customer' },
        { ...article(2, 'Internal one'), audience: 'agents' },
      ],
    });
    await settle(fixture);

    const rows = Array.from(el(fixture).querySelectorAll('.article'));
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('[data-testid="agents-only-tag"]')).toBeNull();
    expect(rows[1].querySelector('[data-testid="agents-only-tag"]')?.textContent).toContain('Agents only');
  });
  describe('send document', () => {
    const withDoc = { ...article(1, 'With doc'), document: { uuid: 'd-uuid', name: 'guide.pdf', size: 10 } };

    async function open(canInsert = true) {
      const { fixture, http } = await setup(conversation(), { canInsert });
      http.expectOne((r) => r.url.endsWith('/kb/suggestions')).flush({ data: [] });
      http.expectOne((r) => r.url.endsWith('/abc/kb/articles')).flush({ data: [withDoc, article(2, 'No doc')] });
      await settle(fixture);
      return { fixture, http };
    }

    const toggle = (fixture: ComponentFixture<KbTab>, index: number) => {
      (el(fixture).querySelectorAll('[data-testid="article-toggle"]')[index] as HTMLElement).click();
      fixture.detectChanges();
    };
    const button = (fixture: ComponentFixture<KbTab>) =>
      el(fixture).querySelector('[data-testid="send-document"]') as HTMLButtonElement | null;

    it('send document button only when article has a document', async () => {
      const { fixture } = await open();
      toggle(fixture, 0);
      expect(button(fixture)).not.toBeNull();
      toggle(fixture, 0);
      toggle(fixture, 1);
      expect(button(fixture)).toBeNull();
    });

    it('send document calls api once on double click', async () => {
      const { fixture, http } = await open();
      toggle(fixture, 0);
      const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
      button(fixture)!.click();
      button(fixture)!.click();
      fixture.detectChanges();
      const req = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/abc/kb/articles/1/send-document'));
      expect(button(fixture)!.disabled).toBe(true);
      req.flush({ data: { id: 5 } });
      fixture.detectChanges();
      expect(snack).toHaveBeenCalledWith('Document sent', 'Dismiss', expect.anything());
      expect(button(fixture)!.disabled).toBe(false);
    });

    it('emits the sent message from the 201 response', async () => {
      const { fixture, http } = await open();
      const emitted: unknown[] = [];
      fixture.componentInstance.sent.subscribe((m) => emitted.push(m));
      toggle(fixture, 0);
      button(fixture)!.click();
      http.expectOne((r) => r.url.endsWith('/send-document')).flush({ data: { id: 5, body: 'guide.pdf' } });
      expect(emitted).toEqual([{ id: 5, body: 'guide.pdf' }]);
    });

    it('shows the api error message on failure and re-enables', async () => {
      const { fixture, http } = await open();
      toggle(fixture, 0);
      const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
      button(fixture)!.click();
      http
        .expectOne((r) => r.url.endsWith('/send-document'))
        .flush({ message: 'This conversation is assigned to another agent.' }, { status: 403, statusText: 'Forbidden' });
      fixture.detectChanges();
      expect(snack).toHaveBeenCalledWith('This conversation is assigned to another agent.', 'Dismiss', expect.anything());
      expect(button(fixture)!.disabled).toBe(false);
    });

    it('send disabled when canInsert is false', async () => {
      const { fixture } = await open(false);
      toggle(fixture, 0);
      expect(button(fixture)!.disabled).toBe(true);
    });
  });
});
