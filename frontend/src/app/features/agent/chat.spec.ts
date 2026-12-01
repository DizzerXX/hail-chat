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
    viewed_kb_articles: [{ id: 1, question: 'Seen', answer: 'Seen answer' }],
    kb_searches: [],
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
    TestBed.inject(AuthService).user.set({ permissions: ['kb.view'] } as never);
    const http = TestBed.inject(HttpTestingController);

    const fixture: ComponentFixture<Chat> = TestBed.createComponent(Chat);
    fixture.detectChanges();

    let suggestionCalls = 0;
    let listCalls = 0;
    const flushKb = (): void => {
      http.match((r) => r.url.endsWith('/kb/suggestions')).forEach((r) => {
        suggestionCalls++;
        r.flush({ data: [{ id: 9, language: 'en', question: 'S', answer: 'A', slug: 's', category: null }] });
      });
      http.match((r) => r.url.endsWith('/kb/articles')).forEach((r) => {
        listCalls++;
        r.flush({ data: [] });
      });
    };
    const load = async (uuid: string): Promise<void> => {
      await TestBed.inject(ApplicationRef).whenStable();
      http.expectOne((r) => r.url.endsWith(`/agent/conversations/${uuid}`)).flush({ data: conversation(uuid) });
      await TestBed.inject(ApplicationRef).whenStable();
      http.match((r) => r.url.endsWith('/history')).forEach((r) => r.flush({ data: null }));
      flushKb();
      fixture.detectChanges();
      await TestBed.inject(ApplicationRef).whenStable();
      flushKb();
      fixture.detectChanges();
      await TestBed.inject(ApplicationRef).whenStable();
      fixture.detectChanges();
    };
    const selected = (): string =>
      (fixture.nativeElement as HTMLElement)
        .querySelector('.mat-mdc-tab[aria-selected="true"]')
        ?.textContent?.trim() ?? '';
    const tabs = (): HTMLElement[] => [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.mat-mdc-tab'),
    ];

    const open = async (index: number): Promise<void> => {
      tabs()[index].click();
      fixture.detectChanges();
      await TestBed.inject(ApplicationRef).whenStable();
      flushKb();
      fixture.detectChanges();
      await TestBed.inject(ApplicationRef).whenStable();
      await new Promise((resolve) => setTimeout(resolve, 50));
      fixture.detectChanges();
      flushKb();
    };
    // Material keeps the tab body's DOM detached until its animation ends (which
    // never happens in jsdom), so reach the KbTab through the component itself.
    interface Kb {
      term: () => string;
      onInput: (value: string) => void;
    }
    const kbInstance = (): Kb =>
      (fixture.componentInstance as unknown as { kbTab: () => Kb }).kbTab();

    await load('a');
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Details', 'KBase2']);
    expect(selected()).toBe('Details');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Duration');
    expect(listCalls).toBe(0);
    expect(suggestionCalls).toBe(1);

    await open(1);
    expect(selected()).toBe('KBase2');
    expect(listCalls).toBe(1);
    const kb = kbInstance();
    kb.onInput('kept');

    await open(0);
    expect(selected()).toBe('Details');
    expect(tabs()[1].textContent?.trim()).toBe('KBase2');
    await open(1);
    expect(tabs()[1].textContent?.trim()).toBe('KBase2');
    expect(kbInstance()).toBe(kb);
    expect(kb.term()).toBe('kept');
    expect(suggestionCalls).toBe(1);
    expect(listCalls).toBe(1);

    params.next(convertToParamMap({ uuid: 'b' }));
    await load('b');
    expect(selected()).toBe('Details');
    http.match(() => true).forEach((r) => r.flush({ data: [] }));
    http.verify();
  });
});

describe('Chat KBase insert follows the composer', () => {
  async function insertEnabled(
    user: Record<string, unknown>,
    extra: Partial<Conversation>,
  ): Promise<boolean> {
    await TestBed.configureTestingModule({
      imports: [Chat],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideAnimationsAsync(),
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ uuid: 'a' })) } },
        { provide: EchoService, useValue: fakeEcho },
      ],
    }).compileComponents();
    TestBed.inject(AuthService).user.set({ permissions: ['kb.view'], ...user } as never);
    const http = TestBed.inject(HttpTestingController);
    const fixture: ComponentFixture<Chat> = TestBed.createComponent(Chat);
    fixture.detectChanges();
    await TestBed.inject(ApplicationRef).whenStable();
    http
      .expectOne((r) => r.url.endsWith('/agent/conversations/a'))
      .flush({ data: { ...conversation('a'), ...extra } });
    await TestBed.inject(ApplicationRef).whenStable();
    fixture.detectChanges();
    await TestBed.inject(ApplicationRef).whenStable();
    http.match(() => true).forEach((r) => r.flush({ data: [] }));
    const kb = (fixture.componentInstance as unknown as { kbTab: () => { canInsert: () => boolean } }).kbTab();
    return kb.canInsert();
  }

  it('appends a sent KB document once even if the broadcast also delivered it', async () => {
    await insertEnabled({ agent: { id: 3 } }, { assigned_agent: { id: 3, display_name: 'Me' } });
    const chat = TestBed.createComponent(Chat).componentInstance as unknown as {
      messages: { (): { id: number }[]; set(v: { id: number }[]): void };
      appendSentMessage(m: { id: number }): void;
    };
    chat.messages.set([]);
    chat.appendSentMessage({ id: 9 });
    chat.appendSentMessage({ id: 9 });
    expect(chat.messages().map((m) => m.id)).toEqual([9]);
  });

  it('is enabled when the agent can reply to their own active chat', async () => {
    expect(await insertEnabled({ agent: { id: 3 } }, { assigned_agent: { id: 3, display_name: 'Me' } })).toBe(true);
  });

  it('is disabled for an account without an agent profile on an open chat', async () => {
    expect(await insertEnabled({}, { assigned_agent: { id: 3, display_name: 'Other' } })).toBe(false);
  });

  it('is disabled when viewing another agent\'s chat without assign rights', async () => {
    expect(await insertEnabled({ agent: { id: 3 } }, { assigned_agent: { id: 9, display_name: 'Other' } })).toBe(false);
  });

  it('is disabled while the chat is queued, not yet active', async () => {
    expect(
      await insertEnabled(
        { agent: { id: 3 } },
        { status: 'awaiting_acceptance', assigned_agent: { id: 3, display_name: 'Me' } },
      ),
    ).toBe(false);
  });
});
