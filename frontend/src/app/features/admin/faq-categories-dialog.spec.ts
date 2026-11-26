import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { ConfirmService } from '../../core/confirm.service';
import { FaqCategoriesDialog } from './faq-categories-dialog';

interface Internals {
  rows: () => { id: number | null }[];
  remove: (row: { id: number | null }, index: number) => Promise<void>;
}

describe('FaqCategoriesDialog', () => {
  it('shows an error and keeps the row when delete fails', async () => {
    await TestBed.configureTestingModule({
      imports: [FaqCategoriesDialog],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideAnimationsAsync(),
        { provide: MatDialogRef, useValue: { close: () => undefined } },
      ],
    }).compileComponents();
    // Auto-confirm: the real ConfirmService opens a dialog; answer it directly.
    const confirm = TestBed.inject(ConfirmService);
    confirm.ask = async () => true;

    const fixture = TestBed.createComponent(FaqCategoriesDialog);
    const http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    http
      .expectOne((r) => r.url.endsWith('/faq-categories'))
      .flush({ data: [{ id: 3, names: { ms: 'Akaun' }, position: 0 }] });
    await TestBed.inject(ApplicationRef).whenStable();

    const dialog = fixture.componentInstance as unknown as Internals;
    expect(dialog.rows()).toHaveLength(1);

    const removing = dialog.remove(dialog.rows()[0], 0);
    await Promise.resolve();
    http
      .expectOne((r) => r.method === 'DELETE' && r.url.endsWith('/faq-categories/3'))
      .flush({ message: 'Category in use.' }, { status: 409, statusText: 'Conflict' });
    await removing;

    expect(dialog.rows()).toHaveLength(1);
    expect(document.body.textContent).toContain('Category in use.');
  });
});
