import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { IdleService } from '../../core/idle.service';
import { NavRail } from '../../core/nav-rail';
import { AdminShell } from './admin-shell';

describe('AdminShell', () => {
  it('admin nav shows Knowledge Base linking to /admin/kb', async () => {
    const permissions = signal(['kb.manage']);
    TestBed.configureTestingModule({
      imports: [AdminShell],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { hasPermission: (p: string) => permissions().includes(p) } },
        { provide: IdleService, useValue: { start: () => undefined, stop: () => undefined } },
      ],
    });
    TestBed.overrideComponent(AdminShell, { remove: { imports: [NavRail] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });

    const fixture = TestBed.createComponent(AdminShell);
    fixture.detectChanges();
    await fixture.whenStable();

    const links = Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('a.nav-item'));
    const kb = links.find((a) => a.textContent?.includes('Knowledge Base'));
    expect(kb).toBeTruthy();
    expect(kb?.getAttribute('href')).toBe('/kb');
      });

  it('hides Knowledge Base without kb.manage', async () => {
    TestBed.configureTestingModule({
      imports: [AdminShell],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { hasPermission: (p: string) => p === 'webhooks.manage' } },
        { provide: IdleService, useValue: { start: () => undefined, stop: () => undefined } },
      ],
    });
    TestBed.overrideComponent(AdminShell, { remove: { imports: [NavRail] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });

    const fixture = TestBed.createComponent(AdminShell);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).not.toContain('Knowledge Base');
  });
});
