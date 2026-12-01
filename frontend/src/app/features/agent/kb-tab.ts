import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Conversation, Message, PublicKbArticle } from '../../core/api-types';
import { AgentApiService } from './agent-api.service';

/**
 * Right-panel knowledge base for the agent chat: what the visitor already read
 * and searched, suggested articles, and a searchable list. An agent can insert
 * an article's answer into the draft; Send document is the only action that posts a message.
 */
@Component({
  selector: 'app-kb-tab',
  imports: [MatButtonModule, NgTemplateOutlet],
  template: `
    @if (viewed().length > 0) {
      <section>
        <h4>Visitor read</h4>
        @for (item of viewed(); track item.id) {
          <div class="article">
            <ng-container *ngTemplateOutlet="row; context: { $implicit: item, key: 'v' + item.id }" />
          </div>
        }
      </section>
    }

    @if (searches().length > 0) {
      <section>
        <h4>Visitor searched</h4>
        <div class="chips">
          @for (term of searches(); track term) {
            <button type="button" class="chip" data-testid="searched-chip" (click)="searchFor(term)">
              {{ term }}
            </button>
          }
        </div>
      </section>
    }

    @if (suggestions().length > 0) {
      <section>
        <h4>Suggested</h4>
        @for (article of suggestions(); track article.id) {
          <div class="article">
            <ng-container *ngTemplateOutlet="row; context: { $implicit: article, key: 's' + article.id }" />
          </div>
        }
      </section>
    }

    <section>
      <h4>Knowledge base</h4>
      <input
        type="search"
        class="search"
        placeholder="Search articles"
        aria-label="Search knowledge base"
        [value]="term()"
        (input)="onInput($any($event.target).value)"
      />
      @if (categories().length > 0) {
        <div class="chips">
          <button
            type="button"
            class="chip"
            data-testid="category-chip"
            [class.on]="categoryId() === null"
            (click)="pickCategory(null)"
          >
            All
          </button>
          @for (category of categories(); track category.id) {
            <button
              type="button"
              class="chip"
              data-testid="category-chip"
              [class.on]="categoryId() === category.id"
              (click)="pickCategory(category.id)"
            >
              {{ category.name }}
            </button>
          }
        </div>
      }
      @if (error(); as message) {
        <p class="empty">{{ message }}</p>
      } @else {
        @for (article of results(); track article.id) {
          <div class="article">
            <ng-container *ngTemplateOutlet="row; context: { $implicit: article, key: 'r' + article.id }" />
          </div>
        } @empty {
          @if (loaded()) {
            <p class="empty">No articles found.</p>
          }
        }
      }
    </section>

    <ng-template #row let-article let-key="key">
      <button
        type="button"
        class="title"
        data-testid="article-toggle"
        [attr.aria-expanded]="expanded() === key"
        (click)="toggle(key)"
      >
        {{ article.question }}
        @if (article.audience === 'agents') {
          <span class="lang" data-testid="agents-only-tag">Agents only</span>
        }
        @if (article.language && article.language !== conversation().language) {
          <span class="lang" data-testid="lang-tag">{{ article.language.toUpperCase() }}</span>
        }
      </button>
      @if (expanded() === key) {
        <p class="answer">{{ article.answer }}</p>
        @if (article.document; as doc) {
          <button type="button" class="doc" data-testid="document-link" (click)="downloadDocument(doc)">
            {{ doc.name }}
          </button>
        }
        <button
          matButton
          data-testid="insert"
          [disabled]="!canInsert()"
          (click)="useArticle(article)"
        >
          Insert into reply
        </button>
        @if (article.document) {
          <button
            matButton
            data-testid="send-document"
            [disabled]="!canInsert() || sending().has(article.id)"
            (click)="sendDocument(article)"
          >
            Send document
          </button>
        }
      }
    </ng-template>
  `,
  styles: `
    :host {
      display: block;
    }
    section {
      margin-bottom: 18px;
    }
    h4 {
      margin: 0 0 8px;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--tde-muted);
    }
    .search {
      width: 100%;
      box-sizing: border-box;
      padding: 8px 10px;
      border: 1px solid var(--tde-border);
      border-radius: 8px;
      background: transparent;
      color: var(--tde-ink);
      font: inherit;
      font-size: 13px;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 8px 0;
    }
    .chip {
      padding: 3px 10px;
      border: 1px solid var(--tde-border);
      border-radius: 999px;
      background: transparent;
      color: var(--tde-ink);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .chip.on {
      background: var(--tde-accent-soft);
      color: var(--tde-accent);
      border-color: var(--tde-accent);
    }
    .article {
      padding: 6px 0;
      border-bottom: 1px solid var(--tde-border);
    }
    .title {
      display: block;
      width: 100%;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--tde-ink);
      font: inherit;
      font-size: 13px;
      text-align: left;
      cursor: pointer;
    }
    .lang {
      margin-left: 6px;
      padding: 0 6px;
      border: 1px solid var(--tde-border);
      border-radius: 4px;
      font-size: 10px;
      font-weight: 600;
      color: var(--tde-muted);
    }
    .answer {
      margin: 6px 0;
      font-size: 13px;
      white-space: pre-wrap;
      color: var(--tde-ink);
    }
    .doc {
      display: block;
      margin: 6px 0;
      padding: 0;
      border: 0;
      background: transparent;
      font: inherit;
      font-size: 13px;
      color: var(--tde-accent);
      text-align: left;
      text-decoration: underline;
      word-break: break-all;
      cursor: pointer;
    }
    .empty {
      margin: 8px 0;
      font-size: 13px;
      color: var(--tde-muted);
    }
  `,
})
export class KbTab {
  private readonly api = inject(AgentApiService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);

  readonly conversation = input.required<Conversation>();
  readonly canInsert = input.required<boolean>();
  /** True while the KBase tab is showing; the article list loads on first activation. */
  readonly active = input(false);
  readonly insert = output<string>();
  /** The message created by Send document, so the thread shows it even if realtime is down. */
  readonly sent = output<Message>();

  protected readonly term = signal('');
  protected readonly categoryId = signal<number | null>(null);
  protected readonly categories = signal<{ id: number; name: string }[]>([]);
  protected readonly results = signal<PublicKbArticle[]>([]);
  protected readonly suggestions = signal<PublicKbArticle[]>([]);
  protected readonly loaded = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly expanded = signal<string | null>(null);
  /** Article ids with a send-document request in flight (blocks double sends). */
  protected readonly sending = signal<ReadonlySet<number>>(new Set());

  protected readonly viewed = computed(() => this.conversation().viewed_kb_articles ?? []);
  protected readonly searches = computed(() => this.conversation().kb_searches ?? []);

  /** Badge count: articles the visitor read, terms they searched, plus suggestions. */
  readonly hint = computed(
    () => this.viewed().length + this.searches().length + this.suggestions().length,
  );

  private seenUuid: string | null = null;
  private listRequested = false;
  private sequence = 0;
  private debounce: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.clearDebounce());
    effect(() => {
      const uuid = this.conversation().uuid;
      const active = this.active();
      untracked(() => {
        if (uuid !== this.seenUuid) {
          this.seenUuid = uuid;
          this.reset();
          this.loadSuggestions(uuid);
        }
        if (active && !this.listRequested) {
          this.listRequested = true;
          this.fetch();
        }
      });
    });
  }

  /** Fetch through the API (Bearer auth), then save via a temporary link. */
  protected downloadDocument(doc: { uuid: string; name: string }): void {
    this.api.kbDocumentBlob(this.conversation().uuid, doc.uuid).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = doc.name;
        link.click();
        // Revoke later: some browsers read the blob after click() returns.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: async (failure: HttpErrorResponse) => {
        this.snackBar.open(await this.errorMessage(failure), 'Dismiss', { duration: 4000 });
      },
    });
  }

  private readBlob(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
  }

  /** A blob request delivers the JSON error body as a Blob; read the message out of it. */
  private async errorMessage(failure: HttpErrorResponse): Promise<string> {
    try {
      const body = failure.error instanceof Blob ? JSON.parse(await this.readBlob(failure.error)) : failure.error;
      if (typeof body?.message === 'string' && body.message !== '') {
        return body.message;
      }
    } catch {
      // Not JSON; fall through to the generic text.
    }
    return failure.status === 404 ? 'This document is no longer available.' : 'Could not download the document.';
  }

  protected toggle(key: string): void {
    this.expanded.update((current) => (current === key ? null : key));
  }

  protected onInput(value: string): void {
    this.term.set(value);
    this.clearDebounce();
    this.debounce = setTimeout(() => this.fetch(), 300);
  }

  protected searchFor(value: string): void {
    this.clearDebounce();
    this.term.set(value);
    this.fetch();
  }

  protected pickCategory(id: number | null): void {
    this.clearDebounce();
    this.categoryId.set(id);
    this.fetch();
  }

  protected useArticle(article: PublicKbArticle): void {
    if (!this.canInsert()) {
      return;
    }
    // Usage counting is best effort; a failure must never block the insert.
    this.api.kbUsed(this.conversation().uuid, article.id).subscribe({ error: () => undefined });
    this.insert.emit(article.answer);
  }

  protected sendDocument(article: PublicKbArticle): void {
    if (!this.canInsert() || this.sending().has(article.id)) {
      return;
    }
    this.setSending(article.id, true);
    // The 201 goes to the thread through the parent's de-duplicated append; the broadcast may arrive too.
    this.api.kbSendDocument(this.conversation().uuid, article.id).subscribe({
      next: (message) => {
        this.setSending(article.id, false);
        this.sent.emit(message);
        this.snackBar.open('Document sent', 'Dismiss', { duration: 3000 });
      },
      error: (failure: HttpErrorResponse) => {
        this.setSending(article.id, false);
        this.snackBar.open(failure.error?.message ?? 'Could not send the document.', 'Dismiss', { duration: 4000 });
      },
    });
  }

  private setSending(id: number, on: boolean): void {
    this.sending.update((current) => {
      const next = new Set(current);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  private reset(): void {
    this.clearDebounce();
    this.sequence++;
    this.term.set('');
    this.categoryId.set(null);
    this.categories.set([]);
    this.results.set([]);
    this.suggestions.set([]);
    this.loaded.set(false);
    this.error.set(null);
    this.expanded.set(null);
    this.listRequested = false;
  }

  private clearDebounce(): void {
    if (this.debounce !== null) {
      clearTimeout(this.debounce);
      this.debounce = null;
    }
  }

  private loadSuggestions(uuid: string): void {
    // Suggestions are a hint: a failure (e.g. no kb.view) just leaves the section out.
    this.api
      .kbSuggestions(uuid)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: (response) => {
        if (this.seenUuid === uuid) {
          this.suggestions.set(response.data);
        }
      },
      error: () => undefined,
    });
  }

  private fetch(): void {
    const conversation = this.conversation();
    const search = this.term().trim();
    const categoryId = this.categoryId();
    const sequence = ++this.sequence;

    this.api
      .kbSearch(conversation.uuid, { search, categoryId: categoryId ?? undefined })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (sequence !== this.sequence) {
            return;
          }
          this.error.set(null);
          this.results.set(response.data);
          this.loaded.set(true);
          if (search === '' && categoryId === null) {
            const seen = new Map<number, string>();
            for (const article of response.data) {
              if (article.category && !seen.has(article.category.id)) {
                seen.set(article.category.id, article.category.name);
              }
            }
            this.categories.set([...seen].map(([id, name]) => ({ id, name })));
          }
        },
        error: (failure: HttpErrorResponse) => {
          if (sequence !== this.sequence) {
            return;
          }
          if (failure.status === 403) {
            this.results.set([]);
            this.error.set('You do not have access to this inbox’s knowledge base.');
          } else {
            // Never leave the previous term's results under the new term or chip.
            this.results.set([]);
            // A failed first load must be retried the next time the tab is shown.
            if (!this.loaded()) {
              this.listRequested = false;
            }
            this.snackBar.open('Could not search the knowledge base.', 'Dismiss', { duration: 4000 });
          }
        },
      });
  }
}
