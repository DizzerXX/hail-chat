import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { FaqGroup } from '../../core/api-types';
import { FaqDialog } from './faq-dialog';

interface FaqDialogInternals {
  forms: Record<
    'ms' | 'en',
    { enabled: boolean; question: string; answer: string; keywords: string[]; status: string }
  >;
  categoryId: number | null;
  slug: string;
  inboxId: number | null;
  reviewerNotes: string;
  save: () => Promise<void>;
  categories: () => unknown[];
  inboxesUnavailable: () => boolean;
  inboxOptions: () => { id: number; name: string }[];
  valid: () => boolean;
  addKeyword: (language: 'ms' | 'en', value: string) => void;
  removeKeyword: (language: 'ms' | 'en', value: string) => void;
}

const group: FaqGroup = {
  translation_group: 'g-1',
  category: null,
  slug: 'reset-password',
  inbox_id: null,
  reviewer_notes: null,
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

async function makeDialog(data: FaqGroup | null): Promise<FaqDialogInternals> {
  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    imports: [FaqDialog],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideAnimationsAsync(),
      { provide: MatDialogRef, useValue: { close: () => undefined } },
      { provide: MAT_DIALOG_DATA, useValue: data },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(FaqDialog);
  await fixture.whenStable();

  return fixture.componentInstance as unknown as FaqDialogInternals;
}

describe('FaqDialog', () => {
  it('prefills forms from an existing group and marks missing languages disabled', async () => {
    const dialog = await makeDialog(group);

    expect(dialog.forms.ms.enabled).toBe(true);
    expect(dialog.forms.ms.question).toBe('Soalan BM?');
    expect(dialog.forms.en.enabled).toBe(false);
    expect(dialog.valid()).toBe(true);
  });

  it('requires question and answer for every enabled language', async () => {
    const dialog = await makeDialog(null);

    // New FAQ defaults to BM enabled but empty.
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

  it('submits status per language and group fields', async () => {
    const dialog = await makeDialog(group);
    const http = TestBed.inject(HttpTestingController);

    dialog.forms.en.enabled = true;
    dialog.forms.en.question = 'Question?';
    dialog.forms.en.answer = 'Answer.';
    dialog.forms.en.status = 'in_review';
    dialog.categoryId = 4;
    dialog.slug = 'reset-pw';
    dialog.inboxId = 2;
    dialog.reviewerNotes = 'check wording';

    const saving = dialog.save();
    const req = http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/faqs/g-1'));
    expect(req.request.body.translations.en.status).toBe('in_review');
    expect(req.request.body.translations.ms.status).toBe('approved');
    expect(req.request.body.category_id).toBe(4);
    expect(req.request.body.slug).toBe('reset-pw');
    expect(req.request.body.inbox_id).toBe(2);
    expect(req.request.body.reviewer_notes).toBe('check wording');
    expect(JSON.stringify(req.request.body)).not.toContain('is_active');
    req.flush({ data: group });
    await saving;
  });

  it('survives a 403 on inboxes: loads categories, keeps the inbox id, saves it unchanged', async () => {
    const withInbox: FaqGroup = { ...group, inbox_id: 7 };
    const dialog = await makeDialog(withInbox);
    const http = TestBed.inject(HttpTestingController);

    http
      .expectOne((r) => r.url.endsWith('/faqs/inboxes'))
      .flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    http
      .expectOne((r) => r.url.endsWith('/faq-categories'))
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

  it('loads inbox choices from the FAQ inbox endpoint', async () => {
    const dialog = await makeDialog(null);
    const http = TestBed.inject(HttpTestingController);

    http
      .expectOne((r) => r.url.endsWith('/faqs/inboxes'))
      .flush({ data: [{ id: 3, name: 'Support', slug: 'support' }] });
    http.expectOne((r) => r.url.endsWith('/faq-categories')).flush({ data: [] });
    await TestBed.inject(ApplicationRef).whenStable();

    expect(dialog.inboxesUnavailable()).toBe(false);
    expect(dialog.inboxOptions()).toEqual([{ id: 3, name: 'Support', slug: 'support' }]);
  });
});
