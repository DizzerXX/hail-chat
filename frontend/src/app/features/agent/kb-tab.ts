import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Conversation, PublicFaq } from '../../core/api-types';
import { AgentApiService } from './agent-api.service';

/**
 * Right-panel knowledge base for the agent chat: what the visitor already read
 * and searched, suggested articles, and a searchable list. An agent can insert
 * an article's answer into the draft; nothing is ever sent from here.
 */
@Component({
  selector: 'app-kb-tab',
  imports: [MatButtonModule, NgTemplateOutlet],
  template: `
    @if (viewed().length > 0) {
      <section>
        <h4>Visitor read</h4>
        @for (item of viewed(); track item.id) {
          @let article = known(item.id);
          <div class="article">
            @if (article) {
              <ng-container *ngTemplateOutlet="row; context: { $implicit: article, key: 'v' + item.id }" />
            } @else {
              <div class="title static">{{ item.question }}</div>
            }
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
      @if (categories().length > 1) {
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
      </button>
      @if (expanded() === key) {
        <p class="answer">{{ article.answer }}</p>
        <button
          matButton
          data-testid="insert"
          [disabled]="!canInsert()"
          (click)="useArticle(article)"
        >
          Insert into reply
        </button>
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
    .title.static {
      cursor: default;
    }
    .answer {
      margin: 6px 0;
      font-size: 13px;
      white-space: pre-wrap;
      color: var(--tde-ink);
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

  protected readonly term = signal('');
  protected readonly categoryId = signal<number | null>(null);
  protected readonly categories = signal<{ id: number; name: string }[]>([]);
  protected readonly results = signal<PublicFaq[]>([]);
  protected readonly suggestions = signal<PublicFaq[]>([]);
  protected readonly loaded = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly expanded = signal<string | null>(null);

  protected readonly viewed = computed(() => this.conversation().viewed_faqs ?? []);
  protected readonly searches = computed(() => this.conversation().faq_searches ?? []);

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

  protected known(id: number): PublicFaq | undefined {
    return [...this.results(), ...this.suggestions()].find((faq) => faq.id === id);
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

  protected useArticle(article: PublicFaq): void {
    if (!this.canInsert()) {
      return;
    }
    // Usage counting is best effort; a failure must never block the insert.
    this.api.kbUsed(article.id).subscribe({ error: () => undefined });
    this.insert.emit(article.answer);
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
    // Suggestions are a hint: a failure (e.g. no faqs.view) just leaves the section out.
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
      .kbSearch({
        language: conversation.language,
        inboxId: conversation.inbox?.id,
        search,
        categoryId: categoryId ?? undefined,
      })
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
            for (const faq of response.data) {
              if (faq.category && !seen.has(faq.category.id)) {
                seen.set(faq.category.id, faq.category.name);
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
            this.snackBar.open('Could not search the knowledge base.', 'Dismiss', { duration: 4000 });
          }
        },
      });
  }
}
