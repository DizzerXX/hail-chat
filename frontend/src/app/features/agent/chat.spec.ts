import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { ActivatedRoute, convertToParamMap, ParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { Conversation } from '../../core/api-types';
import { EchoService } from '../../core/echo.service';
import { Chat } from './chat';

const conversation = (uuid: string): Conversation =>
  ({
    uuid,
    status: 'active',
    language: 'en',
    visitor: { name: 'Vee', email: null, phone: null },
    inbox: { id: 7, slug: 'support', name: 'Support' },
    meta: null,
    messages: [],
    viewed_faqs: [{ id: 1, question: 'Seen' }],
    faq_searches: [],
    last_activity_at: '2026-11-27T00:00:00Z',
    accepted_at: null,
    closed_at: null,
    created_at: '2026-11-27T00:00:00Z',
  }) as Conversation;

// The realtime socket is the boundary: a chainable no-op stands in for Reverb.
const channel: Record<string, unknown> = {};
channel['listen'] = () => channel;
const fakeEcho = {
  connected: signal(true),
  echo: { channel: () => channel, private: () => channel, leave: () => undefined },
};

describe('Chat right panel tabs', () => {
  it('Details tab is default and resets on conversation change', async () => {
    const params = new BehaviorSubject<ParamMap>(convertToParamMap({ uuid: 'a' }));
    await TestBed.configureTestingModule({
      imports: [Chat],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideAnimationsAsync(),
        { provide: ActivatedRoute, useValue: { paramMap: params } },
        { provide: EchoService, useValue: fakeEcho },
      ],
    }).compileComponents();
    TestBed.inject(AuthService).user.set({ permissions: ['faqs.view'] } as never);
    const http = TestBed.inject(HttpTestingController);

    const fixture: ComponentFixture<Chat> = TestBed.createComponent(Chat);
    fixture.detectChanges();

    const load = async (uuid: string): Promise<void> => {
      await TestBed.inject(ApplicationRef).whenStable();
      http.expectOne((r) => r.url.endsWith(`/agent/conversations/${uuid}`)).flush({ data: conversation(uuid) });
      await TestBed.inject(ApplicationRef).whenStable();
      http.match((r) => r.url.endsWith('/history')).forEach((r) => r.flush({ data: null }));
      http.match((r) => r.url.endsWith('/faq-suggestions')).forEach((r) => r.flush({ data: [] }));
      http.match((r) => r.url.endsWith('/agent/faqs')).forEach((r) => r.flush({ data: [] }));
      fixture.detectChanges();
      await TestBed.inject(ApplicationRef).whenStable();
    };
    const selected = (): string =>
      (fixture.nativeElement as HTMLElement)
        .querySelector('.mat-mdc-tab[aria-selected="true"]')
        ?.textContent?.trim() ?? '';
    const tabs = (): HTMLElement[] => [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.mat-mdc-tab'),
    ];

    await load('a');
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Details', 'KBase1']);
    expect(selected()).toBe('Details');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Duration');

    tabs()[1].click();
    fixture.detectChanges();
    await TestBed.inject(ApplicationRef).whenStable();
    http.match((r) => r.url.endsWith('/agent/faqs')).forEach((r) => r.flush({ data: [] }));
    fixture.detectChanges();
    expect(selected()).toBe('KBase1');

    params.next(convertToParamMap({ uuid: 'b' }));
    await load('b');
    expect(selected()).toBe('Details');
    http.match(() => true).forEach((r) => r.flush({ data: [] }));
    http.verify();
  });
});
