import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { AppConfigService } from '../../core/app-config.service';
import { ConfirmService } from '../../core/confirm.service';
import { KbArticleGroup } from '../../core/api-types';
import { KbArticleDialog } from './kb-article-dialog';

interface KbArticleDialogInternals {
  forms: Record<
    'ms' | 'en',
    { enabled: boolean; question: string; answer: string; keywords: string[]; status: string }
  >;
  categoryId: number | null;
  inboxId: number | null;
  statusOptions: (language: 'ms' | 'en') => { value: string; label: string }[];
  audience: 'customer' | 'agents';
  reviewerNotes: string;
  save: () => Promise<void>;
  categories: () => unknown[];
  inboxesUnavailable: () => boolean;
  inboxOptions: () => { id: number; name: string }[];
  valid: () => boolean;
  addKeyword: (language: 'ms' | 'en', value: string) => void;
  removeKeyword: (language: 'ms' | 'en', value: string) => void;
  documents: () => { id: number; version: number }[];
  upload: (input: HTMLInputElement) => Promise<void>;
  removeDocument: (doc: { id: number; version: number }) => Promise<void>;
  canTranslate: (language: 'ms' | 'en') => boolean;
  translateFrom: (language: 'ms' | 'en') => Promise<void>;
  pending: () => { en?: unknown };
  isStale: (language: 'ms' | 'en') => boolean;
  failedError: (language: 'ms' | 'en') => string | null;
}

const group: KbArticleGroup = {
  translation_group: 'g-1',
  category: null,
  slug: 'reset-password',
  inbox_id: null,
  audience: 'customer',
  reviewer_notes: null,
  pending_translations: {},
  translations: {
    ms: {
      id: 1,
      question: 'Soalan BM?',
      answer: 'Jawapan BM.',
      keywords: ['kata laluan'],
      status: 'approved',
      usage_count: 3,
    },
    en: null,
  },
  usage_count: 3,
  updated_at: '2026-07-09T00:00:00Z',
};

async function makeDialog(data: KbArticleGroup | null): Promise<KbArticleDialogInternals> {
  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    imports: [KbArticleDialog],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideAnimationsAsync(),
      { provide: MatDialogRef, useValue: { close: () => undefined } },
      { provide: MAT_DIALOG_DATA, useValue: data },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(KbArticleDialog);
  await fixture.whenStable();

  return fixture.componentInstance as unknown as KbArticleDialogInternals;
}

describe('KbArticleDialog', () => {
  it('prefills forms from an existing group and marks missing languages disabled', async () => {
    const dialog = await makeDialog(group);

    expect(dialog.forms.ms.enabled).toBe(true);
    expect(dialog.forms.ms.question).toBe('Soalan BM?');
    expect(dialog.forms.en.enabled).toBe(false);
    expect(dialog.valid()).toBe(true);
  });

  it('requires question and answer for every enabled language', async () => {
    const dialog = await makeDialog(null);

    // New KB article defaults to BM enabled but empty.
    expect(dialog.forms.ms.enabled).toBe(true);
    expect(dialog.valid()).toBe(false);

    dialog.forms.ms.question = 'Bagaimana?';
    dialog.forms.ms.answer = 'Begini.';
    expect(dialog.valid()).toBe(true);

    dialog.forms.en.enabled = true;
    expect(dialog.valid()).toBe(false);
  });

  it('normalizes keywords and prevents duplicates', async () => {
    const dialog = await makeDialog(null);

    dialog.addKeyword('ms', '  Kata Laluan ');
    dialog.addKeyword('ms', 'kata laluan');
    expect(dialog.forms.ms.keywords).toEqual(['kata laluan']);

    dialog.removeKeyword('ms', 'kata laluan');
    expect(dialog.forms.ms.keywords).toEqual([]);
  });

  it('offers statuses that follow the review flow from the saved status', async () => {
    const options = (dialog: KbArticleDialogInternals, language: 'ms' | 'en') =>
      dialog.statusOptions(language).map((option) => option.value);

    const created = await makeDialog(null);
    expect(options(created, 'ms')).toEqual(['draft', 'in_review']);

    const approved = await makeDialog(group);
    expect(options(approved, 'ms')).toEqual(['needs_update', 'approved']);
    expect(options(approved, 'en')).toEqual(['draft', 'in_review']);

    const inReview = await makeDialog({ ...group, translations: { ...group.translations, ms: { ...group.translations.ms!, status: 'in_review' } } });
    expect(options(inReview, 'ms')).toEqual(['in_review', 'needs_update', 'approved']);

    const needsUpdate = await makeDialog({ ...group, translations: { ...group.translations, ms: { ...group.translations.ms!, status: 'needs_update' } } });
    expect(options(needsUpdate, 'ms')).toEqual(['in_review', 'needs_update', 'approved']);

    // Picking a status in the form does not re-filter the list.
    inReview.forms.ms.status = 'needs_update';
    expect(options(inReview, 'ms')).toEqual(['in_review', 'needs_update', 'approved']);
  });

  it('submits status per language and group fields', async () => {
    const dialog = await makeDialog(group);
    const http = TestBed.inject(HttpTestingController);

    dialog.forms.en.enabled = true;
    dialog.forms.en.question = 'Question?';
    dialog.forms.en.answer = 'Answer.';
    dialog.forms.en.status = 'in_review';
    dialog.categoryId = 4;
    dialog.inboxId = 2;
    dialog.reviewerNotes = 'check wording';

    const saving = dialog.save();
    const req = http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/kb/articles/g-1'));
    expect(req.request.body.translations.en.status).toBe('in_review');
    expect(req.request.body.translations.ms.status).toBe('approved');
    expect(req.request.body.category_id).toBe(4);
    expect(req.request.body.slug).toBeUndefined();
    expect(req.request.body.inbox_id).toBe(2);
    expect(req.request.body.reviewer_notes).toBe('check wording');
    expect(JSON.stringify(req.request.body)).not.toContain('is_active');
    req.flush({ data: group });
    await saving;
  });

  it('defaults audience to customer and sends it', async () => {
    const dialog = await makeDialog(null);
    const http = TestBed.inject(HttpTestingController);

    expect(dialog.audience).toBe('customer');
    dialog.forms.ms.question = 'Q?';
    dialog.forms.ms.answer = 'A.';

    const saving = dialog.save();
    const create = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/kb/articles'));
    expect(create.request.body.audience).toBe('customer');
    create.flush({ data: group });
    await saving;

    dialog.audience = 'agents';
    const again = dialog.save();
    const req = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/kb/articles'));
    expect(req.request.body.audience).toBe('agents');
    req.flush({ data: group });
    await again;
  });

  it('survives a 403 on inboxes: loads categories, keeps the inbox id, saves it unchanged', async () => {
    const withInbox: KbArticleGroup = { ...group, inbox_id: 7 };
    const dialog = await makeDialog(withInbox);
    const http = TestBed.inject(HttpTestingController);

    http
      .expectOne((r) => r.url.endsWith('/kb/articles/inboxes'))
      .flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    http
      .expectOne((r) => r.url.endsWith('/kb/categories'))
      .flush({ data: [{ id: 1, names: { ms: 'Akaun' }, position: 0 }] });
    await TestBed.inject(ApplicationRef).whenStable();

    expect(dialog.categories()).toHaveLength(1);
    expect(dialog.inboxesUnavailable()).toBe(true);
    expect(dialog.inboxOptions()).toEqual([{ id: 7, name: 'Inbox #7' }]);

    const saving = dialog.save();
    const req = http.expectOne((r) => r.method === 'PUT');
    expect(req.request.body.inbox_id).toBe(7);
    req.flush({ data: withInbox });
    await saving;
  });

  it('loads inbox choices from the KB article inbox endpoint', async () => {
    const dialog = await makeDialog(null);
    const http = TestBed.inject(HttpTestingController);

    http
      .expectOne((r) => r.url.endsWith('/kb/articles/inboxes'))
      .flush({ data: [{ id: 3, name: 'Support', slug: 'support' }] });
    http.expectOne((r) => r.url.endsWith('/kb/categories')).flush({ data: [] });
    await TestBed.inject(ApplicationRef).whenStable();

    expect(dialog.inboxesUnavailable()).toBe(false);
    expect(dialog.inboxOptions()).toEqual([{ id: 3, name: 'Support', slug: 'support' }]);
  });

  describe('document section', () => {
    const doc = (id: number, version: number) => ({
      id,
      uuid: `u-${id}`,
      version,
      name: `v${version}.pdf`,
      mime_type: 'application/pdf',
      size: 2048,
      created_at: '2026-11-26T00:00:00Z',
    });

    async function open(data: KbArticleGroup | null) {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [KbArticleDialog],
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideAnimationsAsync(),
          { provide: MatDialogRef, useValue: { close: () => undefined } },
          { provide: MAT_DIALOG_DATA, useValue: data },
        ],
      }).compileComponents();
      const fixture = TestBed.createComponent(KbArticleDialog);
      fixture.detectChanges();
      return {
        fixture,
        http: TestBed.inject(HttpTestingController),
        dialog: fixture.componentInstance as unknown as KbArticleDialogInternals,
      };
    }

    it('tells a new, unsaved KB article to save first and requests no documents', async () => {
      const { fixture, http } = await open(null);
      await fixture.whenStable();

      expect(fixture.nativeElement.querySelector('[data-testid="document-hint"]')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('input[type="file"]')).toBeNull();
      http.expectNone((r) => r.url.includes('/documents'));
    });

    it('lists versions newest first for an existing KB article', async () => {
      const { fixture, http } = await open(group);
      http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles/g-1/documents')).flush({ data: [doc(2, 2), doc(1, 1)] });
      await fixture.whenStable();
      fixture.detectChanges();

      const rows = fixture.nativeElement.querySelectorAll('[data-testid="doc-version"]');
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain('v2');
      expect(rows[0].textContent).toContain('Current');
      expect(rows[1].textContent).not.toContain('Current');
    });

    it('uploads the chosen file as multipart and reloads the versions', async () => {
      const { fixture, http, dialog } = await open(group);
      http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/documents')).flush({ data: [] });
      await fixture.whenStable();

      const file = new File(['%PDF'], 'guide.pdf', { type: 'application/pdf' });
      const input = { files: [file], value: 'x' } as unknown as HTMLInputElement;
      const uploading = dialog.upload(input);
      const req = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/kb/articles/g-1/document'));
      expect(req.request.body instanceof FormData).toBe(true);
      expect((req.request.body as FormData).get('file')).toBeInstanceOf(File);
      req.flush({ data: doc(1, 1) });
      await Promise.resolve();
      http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/documents')).flush({ data: [doc(1, 1)] });
      await uploading;

      expect(dialog.documents()).toHaveLength(1);
      expect(input.value).toBe('');
    });

    it('shows the server validation message when an upload is rejected', async () => {
      const { fixture, http, dialog } = await open(group);
      http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/documents')).flush({ data: [] });
      await fixture.whenStable();
      const open$ = vi.spyOn(TestBed.inject(MatSnackBar), 'open');

      const uploading = dialog.upload({ files: [new File(['x'], 'a.pdf')], value: '' } as unknown as HTMLInputElement);
      http
        .expectOne((r) => r.method === 'POST')
        .flush(
          { message: 'bad', errors: { file: ['This file was rejected by the malware scanner.'] } },
          { status: 422, statusText: 'Unprocessable' },
        );
      await uploading;

      expect(open$).toHaveBeenCalledWith('This file was rejected by the malware scanner.', 'Dismiss', { duration: 5000 });
    });

    it('deletes a version only after confirmation', async () => {
      const { fixture, http, dialog } = await open(group);
      http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/documents')).flush({ data: [doc(2, 2), doc(1, 1)] });
      await fixture.whenStable();
      const confirm = TestBed.inject(ConfirmService);

      confirm.ask = async () => false;
      await dialog.removeDocument(dialog.documents()[0]);
      http.expectNone((r) => r.method === 'DELETE');

      confirm.ask = async () => true;
      const removing = dialog.removeDocument(dialog.documents()[0]);
      await Promise.resolve();
      http.expectOne((r) => r.method === 'DELETE' && r.url.endsWith('/kb/articles/g-1/documents/2')).flush(null, { status: 204, statusText: 'No Content' });
      await Promise.resolve();
      await Promise.resolve();
      http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/documents')).flush({ data: [doc(1, 1)] });
      await removing;

      expect(dialog.documents().map((d) => d.version)).toEqual([1]);
    });
  });

  describe('machine translation', () => {
    function enable(enabled: boolean): void {
      TestBed.inject(AppConfigService).config.set({
        translation: { enabled, method: enabled ? 'manual' : null },
      } as never);
    }

    it('offers the button only for a missing or unapproved target, when the source is saved and translation is on', async () => {
      const dialog = await makeDialog(group);

      enable(false);
      expect(dialog.canTranslate('en')).toBe(false);

      enable(true);
      expect(dialog.canTranslate('en')).toBe(true);
      // The source language itself has nothing to translate from, and an approved row is never offered.
      expect(dialog.canTranslate('ms')).toBe(false);
    });

    it('is not offered on a new, unsaved KB article', async () => {
      const dialog = await makeDialog(null);
      enable(true);

      expect(dialog.canTranslate('en')).toBe(false);
    });

    it('translate queues the job, shows Translating and fills the form when the poll finds it done', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        const dialog = await makeDialog(group);
        const http = TestBed.inject(HttpTestingController);
        enable(true);

        const translating = dialog.translateFrom('en');
        const req = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/kb/articles/g-1/translate'));
        expect(req.request.body).toEqual({ source: 'ms', target: 'en' });
        req.flush({ data: { ...group, pending_translations: { en: { status: 'queued' } } } }, { status: 202, statusText: 'Accepted' });
        await translating;

        expect(dialog.pending().en).toEqual({ status: 'queued' });
        expect(dialog.forms.en.enabled).toBe(false);

        // Still queued after the first tick: keeps polling.
        await vi.advanceTimersByTimeAsync(3000);
        http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles')).flush({
          data: [{ ...group, pending_translations: { en: { status: 'queued' } } }],
        });
        expect(dialog.pending().en).toEqual({ status: 'queued' });

        await vi.advanceTimersByTimeAsync(3000);
        http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles')).flush({
          data: [
            {
              ...group,
              translations: {
                ...group.translations,
                en: { id: 2, question: '[en] Q', answer: '[en] A', keywords: ['[en] k'], status: 'in_review', usage_count: 0 },
              },
            },
          ],
        });

        expect(dialog.pending()).toEqual({});
        expect(dialog.forms.en).toEqual({
          enabled: true,
          question: '[en] Q',
          answer: '[en] A',
          keywords: ['[en] k'],
          status: 'in_review',
        });

        // Nothing queued any more: no further polling.
        await vi.advanceTimersByTimeAsync(9000);
        http.expectNone((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'));
      } finally {
        vi.useRealTimers();
      }
    });

    it('dialog polls while queued and shows retry on failed', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        const dialog = await makeDialog({ ...group, pending_translations: { en: { status: 'queued' } } });
        const http = TestBed.inject(HttpTestingController);
        enable(true);

        await vi.advanceTimersByTimeAsync(3000);
        http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles')).flush({
          data: [{ ...group, pending_translations: { en: { status: 'failed', error: 'Translation server unreachable.' } } }],
        });

        expect(dialog.pending().en).toEqual({ status: 'failed', error: 'Translation server unreachable.' });
        await vi.advanceTimersByTimeAsync(9000);
        http.expectNone((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'));

        // Retry posts the translate request again.
        const retry = dialog.translateFrom('en');
        http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/kb/articles/g-1/translate')).flush(
          { data: { ...group, pending_translations: { en: { status: 'queued' } } } },
          { status: 202, statusText: 'Accepted' },
        );
        await retry;
        expect(dialog.pending().en).toEqual({ status: 'queued' });
      } finally {
        vi.useRealTimers();
      }
    });

    it('shows Retry for a queued entry older than five minutes', async () => {
      const now = Math.floor(Date.now() / 1000);
      const dialog = await makeDialog({
        ...group,
        pending_translations: { en: { status: 'queued', queued_at: now - 400 }, ms: { status: 'queued', queued_at: now - 10 } },
      });

      // Stale: Retry is offered (the template shows it for a non-null failedError).
      expect(dialog.isStale('en')).toBe(true);
      expect(dialog.failedError('en')).toBe('The translation did not finish.');
      // Fresh: still shows Translating, no Retry.
      expect(dialog.isStale('ms')).toBe(false);
      expect(dialog.failedError('ms')).toBeNull();
    });

    it('stops polling after two minutes', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      try {
        await makeDialog({ ...group, pending_translations: { en: { status: 'queued' } } });
        const http = TestBed.inject(HttpTestingController);

        for (let i = 0; i < 40; i++) {
          await vi.advanceTimersByTimeAsync(3000);
          http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/articles')).flush({
            data: [{ ...group, pending_translations: { en: { status: 'queued' } } }],
          });
        }

        await vi.advanceTimersByTimeAsync(9000);
        http.expectNone((r) => r.method === 'GET' && r.url.endsWith('/kb/articles'));
      } finally {
        vi.useRealTimers();
      }
    });

    it('asks before overwriting unsaved edits and stops when declined', async () => {
      const dialog = await makeDialog(group);
      const http = TestBed.inject(HttpTestingController);
      enable(true);
      dialog.forms.en.enabled = true;
      dialog.forms.en.question = 'My draft';

      TestBed.inject(ConfirmService).ask = async () => false;
      await dialog.translateFrom('en');

      http.expectNone((r) => r.url.endsWith('/translate'));
      expect(dialog.forms.en.question).toBe('My draft');
    });

    it.each([
      [409, 'A translation to this language is already in progress.'],
      [503, 'Translation is not configured.'],
    ])('shows the %i message and leaves the form alone', async (status, message) => {
      const dialog = await makeDialog(group);
      const http = TestBed.inject(HttpTestingController);
      const open$ = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
      enable(true);

      const translating = dialog.translateFrom('en');
      http.expectOne((r) => r.url.endsWith('/translate')).flush({ message }, { status, statusText: 'Err' });
      await translating;

      expect(open$).toHaveBeenCalledWith(message, 'Dismiss', { duration: 5000 });
      expect(dialog.forms.en.enabled).toBe(false);
    });
  });
});
