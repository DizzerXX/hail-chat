import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { ConfirmService } from '../../core/confirm.service';
import { KbAccessKeysDialog } from './kb-access-keys-dialog';

interface Internals {
  name: { set: (value: string) => void };
  origins: { set: (value: string) => void };
  create: () => Promise<void>;
  revoke: (key: { id: number }) => Promise<void>;
}

const row = {
  id: 4,
  name: 'CRM',
  key_prefix: 'kbk_abcd',
  allowed_origins: ['https://crm.example.com'],
  last_used_at: null,
  revoked_at: null,
  created_at: '2026-11-30T00:00:00+00:00',
};

async function setup(confirmAnswer = true) {
  await TestBed.configureTestingModule({
    imports: [KbAccessKeysDialog],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideAnimationsAsync(),
      { provide: MatDialogRef, useValue: { close: () => undefined } },
    ],
  }).compileComponents();
  const confirm = TestBed.inject(ConfirmService);
  const asked: string[] = [];
  confirm.ask = async (options) => {
    asked.push(options.message);
    return confirmAnswer;
  };
  const fixture = TestBed.createComponent(KbAccessKeysDialog);
  const http = TestBed.inject(HttpTestingController);
  await fixture.whenStable();
  http.expectOne((r) => r.url.endsWith('/kb/access-keys')).flush({ data: [row] });
  await TestBed.inject(ApplicationRef).whenStable();
  return { fixture, http, asked, dialog: fixture.componentInstance as unknown as Internals };
}

describe('KbAccessKeysDialog', () => {
  it('create shows plain key once with copy', async () => {
    const { fixture, http, dialog } = await setup();
    dialog.name.set('Main CRM');
    dialog.origins.set('https://crm.example.com\nhttp://localhost:8080');

    const creating = dialog.create();
    const request = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/kb/access-keys'));
    expect(request.request.body).toEqual({
      name: 'Main CRM',
      allowed_origins: ['https://crm.example.com', 'http://localhost:8080'],
    });
    request.flush({ data: { ...row, id: 5, name: 'Main CRM', key: 'kbk_PLAINSECRET' } });
    await creating;
    await TestBed.inject(ApplicationRef).whenStable();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('kbk_PLAINSECRET');
    expect(text).toContain('Copy this key now. It will not be shown again.');
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="copy-key"]')).not.toBeNull();

    // A reload of the list must not bring the key back.
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="dismiss-key"]')!.click();
    await TestBed.inject(ApplicationRef).whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('kbk_PLAINSECRET');
  });

  it('revoke asks for confirmation', async () => {
    const declined = await setup(false);
    await declined.dialog.revoke({ id: 4 });
    declined.http.expectNone((r) => r.method === 'DELETE');
    expect(declined.asked).toHaveLength(1);
  });

  it('revoke calls the API and reloads once confirmed', async () => {
    const accepted = await setup(true);
    const revoking = accepted.dialog.revoke({ id: 4 });
    await Promise.resolve();
    accepted.http.expectOne((r) => r.method === 'DELETE' && r.url.endsWith('/kb/access-keys/4')).flush(null, { status: 204, statusText: 'No Content' });
    await Promise.resolve();
    await Promise.resolve();
    accepted.http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/kb/access-keys')).flush({ data: [{ ...row, revoked_at: '2026-11-30T01:00:00+00:00' }] });
    await revoking;
  });
});
