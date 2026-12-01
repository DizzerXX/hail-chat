import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { EMPTY, Subscription, catchError, exhaustMap, firstValueFrom, take, takeWhile, timer } from 'rxjs';
import { AppConfigService } from '../../core/app-config.service';
import { ConfirmService } from '../../core/confirm.service';
import { KbCategory, KbDocument, KbArticleGroup, KbInbox, KbArticleStatus, KbAudience, PendingTranslation } from '../../core/api-types';
import { AdminApiService, KbArticleGroupPayload } from './admin-api.service';
import { KbPreview } from './kb-preview';
import { KB_STATUSES } from './kb-status';

interface TranslationForm {
  enabled: boolean;
  question: string;
  answer: string;
  keywords: string[];
  status: KbArticleStatus;
}

const LANGUAGES = [
  { code: 'ms' as const, label: 'Bahasa Malaysia' },
  { code: 'en' as const, label: 'English' },
];

@Component({
  selector: 'app-kb-article-dialog',
  imports: [
    DatePipe,
    KbPreview,
    FormsModule,
    MatButtonModule,
    MatChipsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTabsModule,
  ],
  template: `
    <h2 mat-dialog-title>{{ group ? 'Edit article' : 'New article' }}</h2>
    <mat-dialog-content>
      <div class="dialog-form group-fields">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Category</mat-label>
          <mat-select [(ngModel)]="categoryId">
            <mat-option [value]="null">Uncategorised</mat-option>
            @for (category of categoryOptions(); track category.id) {
              <mat-option [value]="category.id">{{ categoryName(category) }}</mat-option>
            }
          </mat-select>
        </mat-form-field>

        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Inbox</mat-label>
          <mat-select [(ngModel)]="inboxId">
            <mat-option [value]="null">All inboxes</mat-option>
            @for (inbox of inboxOptions(); track inbox.id) {
              <mat-option [value]="inbox.id">{{ inbox.name }}</mat-option>
            }
          </mat-select>
          @if (inboxesUnavailable()) {
            <mat-hint>The inbox list is unavailable for this account</mat-hint>
          }
        </mat-form-field>

        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Shown to</mat-label>
          <mat-select [(ngModel)]="audience" data-testid="audience">
            <mat-option value="customer">Customers and agents</mat-option>
            <mat-option value="agents">Agents only</mat-option>
          </mat-select>
        </mat-form-field>

        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Slug</mat-label>
          <input matInput [(ngModel)]="slug" maxlength="120" />
          <mat-hint>Leave blank to generate from the question</mat-hint>
        </mat-form-field>

        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Reviewer notes</mat-label>
          <textarea matInput rows="2" [(ngModel)]="reviewerNotes"></textarea>
        </mat-form-field>
      </div>

      <mat-tab-group>
        @for (language of languages; track language.code) {
          <mat-tab>
            <ng-template mat-tab-label>
              {{ language.label }}
              @if (!forms[language.code].enabled) {
                <mat-icon class="missing" aria-label="No version in this language">visibility_off</mat-icon>
              }
            </ng-template>

            <div class="dialog-form tab-body">
              @if (pending()[language.code]?.status === 'queued' && !isStale(language.code)) {
                <p class="translating" data-testid="translating">
                  <mat-icon>hourglass_top</mat-icon>
                  Translating…
                </p>
              } @else if (failedError(language.code); as error) {
                <p class="translate-error" data-testid="translate-error">{{ error }}</p>
                <button matButton="outlined" type="button" data-testid="translate-retry" [disabled]="submitting()" (click)="translateFrom(language.code)">
                  <mat-icon>refresh</mat-icon>
                  Retry
                </button>
              } @else if (canTranslate(language.code)) {
                <button
                  matButton="outlined"
                  type="button"
                  data-testid="translate"
                  [disabled]="submitting()"
                  (click)="translateFrom(language.code)"
                >
                  <mat-icon>translate</mat-icon>
                  Translate from {{ otherLabel(language.code) }}
                </button>
              }
              <mat-slide-toggle [(ngModel)]="forms[language.code].enabled">
                Provide a {{ language.label }} version
              </mat-slide-toggle>

              @if (forms[language.code].enabled) {
                <mat-form-field appearance="outline">
                  <mat-label>Question</mat-label>
                  <input matInput [(ngModel)]="forms[language.code].question" required maxlength="500" />
                </mat-form-field>

                <mat-form-field appearance="outline">
                  <mat-label>Answer</mat-label>
                  <textarea matInput rows="5" [(ngModel)]="forms[language.code].answer" required></textarea>
                </mat-form-field>

                <mat-form-field appearance="outline">
                  <mat-label>Match keywords</mat-label>
                  <mat-chip-grid #grid>
                    @for (keyword of forms[language.code].keywords; track keyword) {
                      <mat-chip-row (removed)="removeKeyword(language.code, keyword)">
                        {{ keyword }}
                        <button matChipRemove aria-label="Remove keyword">
                          <mat-icon>cancel</mat-icon>
                        </button>
                      </mat-chip-row>
                    }
                  </mat-chip-grid>
                  <input
                    [matChipInputFor]="grid"
                    (matChipInputTokenEnd)="addKeyword(language.code, $event.value); $event.chipInput.clear()"
                    placeholder="Type and press Enter"
                  />
                  <mat-hint>The bot matches these words in visitor messages</mat-hint>
                </mat-form-field>

                <mat-form-field appearance="outline" subscriptSizing="dynamic">
                  <mat-label>Status</mat-label>
                  <mat-select [(ngModel)]="forms[language.code].status">
                    @for (status of statuses; track status.value) {
                      <mat-option [value]="status.value">{{ status.label }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>

                <app-kb-preview
                  [audience]="audience"
                  [question]="forms[language.code].question"
                  [answer]="forms[language.code].answer"
                />
              }
            </div>
          </mat-tab>
        }
      </mat-tab-group>

      <section class="documents">
        <h3>Document</h3>
        @if (group) {
          <input
            #fileInput
            type="file"
            hidden
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.png,.jpg,.jpeg"
            (change)="upload(fileInput)"
          />
          <button matButton="outlined" type="button" [disabled]="uploading()" (click)="fileInput.click()">
            <mat-icon>upload_file</mat-icon>
            {{ documents().length > 0 ? 'Upload new version' : 'Upload document' }}
          </button>
          <p class="hint">
            PDF, Office files, text or images. Visitors download the latest version from the widget.
          </p>
          @if (documents().length > 0) {
            <ul class="versions">
              @for (doc of documents(); track doc.id) {
                <li data-testid="doc-version">
                  <span class="ver">v{{ doc.version }}</span>
                  <span class="doc-name">{{ doc.name }}</span>
                  <span class="meta">{{ formatSize(doc.size) }} · {{ doc.created_at | date: 'mediumDate' }}</span>
                  @if ($first) {
                    <span class="current">Current</span>
                  }
                  <button
                    matIconButton
                    type="button"
                    aria-label="Delete this version"
                    data-testid="doc-delete"
                    (click)="removeDocument(doc)"
                  >
                    <mat-icon>delete</mat-icon>
                  </button>
                </li>
              }
            </ul>
          }
        } @else {
          <p class="hint" data-testid="document-hint">Save the article first, then you can attach a document.</p>
        }
      </section>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton mat-dialog-close>Cancel</button>
      <button matButton="filled" [disabled]="!valid()" (click)="save()">Save</button>
    </mat-dialog-actions>
  `,
  styles: `
    .group-fields {
      padding-top: 8px;
      padding-bottom: 8px;
    }
    .tab-body {
      padding-top: 16px;
      min-width: 520px;
    }
    .documents {
      margin-top: 16px;
    }
    .documents h3 {
      margin: 0 0 8px;
      font-size: 14px;
    }
    .hint {
      margin: 6px 0;
      font-size: 12px;
      opacity: 0.7;
    }
    .versions {
      list-style: none;
      margin: 8px 0 0;
      padding: 0;
    }
    .versions li {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 13px;
    }
    .doc-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .meta {
      opacity: 0.7;
    }
    .current {
      font-size: 11px;
      font-weight: 600;
    }
    .translating,
    .translate-error {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      font-size: 13px;
    }
    .translate-error {
      color: var(--mat-sys-error, #b3261e);
    }
    .missing {
      margin-left: 6px;
      font-size: 16px;
      height: 16px;
      width: 16px;
      opacity: 0.6;
    }
  `,
})
export class KbArticleDialog implements OnInit {
  private readonly api = inject(AdminApiService);
  private readonly ref = inject(MatDialogRef<KbArticleDialog, boolean>);
  private readonly snackBar = inject(MatSnackBar);
  private readonly confirm = inject(ConfirmService);
  private readonly appConfig = inject(AppConfigService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly group = inject<KbArticleGroup | null>(MAT_DIALOG_DATA);

  protected readonly languages = LANGUAGES;
  protected readonly statuses = KB_STATUSES;
  protected readonly categories = signal<KbCategory[]>([]);
  protected readonly inboxes = signal<KbInbox[]>([]);
  protected readonly inboxesUnavailable = signal(false);
  private readonly categoriesFailed = signal(false);

  // Keep the group's current inbox/category selectable when its list failed to load.
  protected readonly inboxOptions = computed<{ id: number; name: string }[]>(() => {
    const current = this.group?.inbox_id ?? null;
    const list = this.inboxes();
    return current !== null && !list.some((inbox) => inbox.id === current)
      ? [...list, { id: current, name: `Inbox #${current}` }]
      : list;
  });
  protected readonly categoryOptions = computed<
    { id: number; names: { ms?: string; en?: string } }[]
  >(() => {
    const current = this.group?.category ?? null;
    const list = this.categories();
    return this.categoriesFailed() && current !== null && !list.some((c) => c.id === current.id)
      ? [...list, current]
      : list;
  });

  protected categoryId: number | null = this.group?.category?.id ?? null;
  protected slug = this.group?.slug ?? '';
  protected inboxId: number | null = this.group?.inbox_id ?? null;
  protected audience: KbAudience = this.group?.audience ?? 'customer';
  protected reviewerNotes = this.group?.reviewer_notes ?? '';

  protected readonly forms: Record<'ms' | 'en', TranslationForm> = {
    ms: this.toForm('ms'),
    en: this.toForm('en'),
  };

  protected readonly busy = signal(false);
  protected readonly documents = signal<KbDocument[]>([]);
  protected readonly uploading = signal(false);
  protected readonly submitting = signal(false);
  protected readonly pending = signal<Partial<Record<'ms' | 'en', PendingTranslation>>>(
    this.group?.pending_translations ?? {},
  );
  private poll: Subscription | null = null;
  // What the server holds, so the translate button follows saved state, not unsaved edits.
  private readonly saved = signal(this.group?.translations ?? null);

  async ngOnInit(): Promise<void> {
    // A translation may already be in flight when the dialog opens.
    this.startPolling();
    await Promise.all([
      this.appConfig.load(),
      this.loadCategories(),
      this.loadInboxes(),
      this.loadDocuments(),
    ]);
  }

  private hasQueued(): boolean {
    return Object.values(this.pending()).some((entry) => entry?.status === 'queued');
  }

  /** A queued entry older than 5 minutes: the worker is gone, so allow a retry. */
  protected isStale(language: 'ms' | 'en'): boolean {
    const entry = this.pending()[language];

    return (
      entry?.status === 'queued' &&
      entry.queued_at !== undefined &&
      Date.now() / 1000 - entry.queued_at > 300
    );
  }

  protected failedError(language: 'ms' | 'en'): string | null {
    const entry = this.pending()[language];

    if (entry?.status === 'failed') {
      return entry.error;
    }

    return this.isStale(language) ? 'The translation did not finish.' : null;
  }

  /** Every 3 s for up to 2 min while a language is queued; stops on close or destroy. */
  private startPolling(): void {
    if (!this.group || !this.hasQueued()) {
      return;
    }
    const translationGroup = this.group.translation_group;

    this.poll?.unsubscribe();
    this.poll = timer(3000, 3000)
      .pipe(
        take(40),
        takeWhile(() => this.hasQueued()),
        exhaustMap(() => this.api.kbArticleGroups().pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ data }) => {
        const fresh = data.find((entry) => entry.translation_group === translationGroup);
        this.applyPending(fresh?.pending_translations ?? {}, fresh?.translations ?? null);
      });
  }

  /** A language that left the queue without failing finished: show its saved version. */
  private applyPending(
    next: Partial<Record<'ms' | 'en', PendingTranslation>>,
    translations: KbArticleGroup['translations'] | null,
  ): void {
    const previous = this.pending();
    this.pending.set(next);

    for (const language of LANGUAGES.map((entry) => entry.code)) {
      const translation = translations?.[language] ?? null;

      if (previous[language]?.status === 'queued' && next[language] === undefined && translation) {
        this.forms[language] = {
          enabled: true,
          question: translation.question,
          answer: translation.answer,
          keywords: translation.keywords,
          status: translation.status,
        };
        this.saved.set(translations);
        this.snackBar.open(
          `Translated into ${this.label(language)}. Saved as In review; check it before approving.`,
          'Dismiss',
          { duration: 5000 },
        );
      }
    }
  }

  protected otherLabel(language: 'ms' | 'en'): string {
    return LANGUAGES.find((entry) => entry.code !== language)?.label ?? '';
  }

  /** Needs a saved source version, a target that is not approved, and translation switched on. */
  protected canTranslate(language: 'ms' | 'en'): boolean {
    const saved = this.saved();
    const other = language === 'ms' ? 'en' : 'ms';

    return (
      this.group !== null &&
      saved !== null &&
      this.appConfig.translation().enabled &&
      saved[other] !== null &&
      saved[language]?.status !== 'approved'
    );
  }

  private hasUnsavedEdits(language: 'ms' | 'en'): boolean {
    const form = this.forms[language];
    const saved = this.saved()?.[language] ?? null;

    if (!form.enabled) {
      return saved !== null;
    }

    return (
      form.question !== (saved?.question ?? '') ||
      form.answer !== (saved?.answer ?? '') ||
      form.keywords.join('\n') !== (saved?.keywords ?? []).join('\n') ||
      form.status !== (saved?.status ?? 'draft')
    );
  }

  protected async translateFrom(language: 'ms' | 'en'): Promise<void> {
    if (!this.group) {
      return;
    }
    const source = language === 'ms' ? 'en' : 'ms';

    if (
      this.hasUnsavedEdits(language) &&
      !(await this.confirm.ask({
        message: `Replace your unsaved ${this.label(language)} edits with a machine translation?`,
        danger: true,
      }))
    ) {
      return;
    }

    this.submitting.set(true);
    try {
      const { data } = await firstValueFrom(
        this.api.translateKbArticleGroup(this.group.translation_group, source, language),
      );
      // With a sync queue the job has already finished; applyPending handles both.
      this.pending.update((current) => ({ ...current, [language]: { status: 'queued' } }));
      this.applyPending(data.pending_translations ?? {}, data.translations);
      this.startPolling();
    } catch (error) {
      const message =
        (error as { error?: { message?: string } }).error?.message ?? 'Translation failed.';
      this.snackBar.open(message, 'Dismiss', { duration: 5000 });
    } finally {
      this.submitting.set(false);
    }
  }

  private label(language: 'ms' | 'en'): string {
    return LANGUAGES.find((entry) => entry.code === language)?.label ?? language;
  }

  private async loadDocuments(): Promise<void> {
    if (!this.group) {
      return;
    }
    try {
      this.documents.set(
        (await firstValueFrom(this.api.kbDocuments(this.group.translation_group))).data,
      );
    } catch {
      this.snackBar.open('Could not load documents.', 'Dismiss', { duration: 5000 });
    }
  }

  protected formatSize(bytes: number): string {
    return bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  protected async upload(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !this.group) {
      return;
    }

    this.uploading.set(true);
    try {
      await firstValueFrom(this.api.uploadKbDocument(this.group.translation_group, file));
      await this.loadDocuments();
    } catch (error) {
      const body = (error as { error?: { message?: string; errors?: { file?: string[] } } }).error;
      this.snackBar.open(body?.errors?.file?.[0] ?? body?.message ?? 'Upload failed.', 'Dismiss', {
        duration: 5000,
      });
    } finally {
      this.uploading.set(false);
    }
  }

  protected async removeDocument(doc: KbDocument): Promise<void> {
    if (!this.group) {
      return;
    }
    const message =
      doc.id === this.documents()[0]?.id && this.documents().length > 1
        ? `Delete version ${doc.version}? The previous version becomes current.`
        : `Delete version ${doc.version}?`;
    if (!(await this.confirm.ask({ message, danger: true }))) {
      return;
    }
    try {
      await firstValueFrom(this.api.deleteKbDocument(this.group.translation_group, doc.id));
      await this.loadDocuments();
    } catch {
      this.snackBar.open('Could not delete the document.', 'Dismiss', { duration: 5000 });
    }
  }

  private async loadCategories(): Promise<void> {
    try {
      this.categories.set((await firstValueFrom(this.api.kbCategories())).data);
    } catch {
      this.categoriesFailed.set(true);
      this.snackBar.open('Could not load categories.', 'Dismiss', { duration: 5000 });
    }
  }

  private async loadInboxes(): Promise<void> {
    try {
      this.inboxes.set((await firstValueFrom(this.api.kbInboxes())).data);
    } catch {
      // Request failed: degrade to "All inboxes" + current value.
      this.inboxesUnavailable.set(true);
    }
  }

  protected categoryName(category: { id: number; names: { ms?: string; en?: string } }): string {
    return category.names.en || category.names.ms || `#${category.id}`;
  }

  protected addKeyword(language: 'ms' | 'en', value: string): void {
    const keyword = value.trim().toLowerCase();
    if (keyword !== '' && !this.forms[language].keywords.includes(keyword)) {
      this.forms[language].keywords = [...this.forms[language].keywords, keyword];
    }
  }

  protected removeKeyword(language: 'ms' | 'en', keyword: string): void {
    this.forms[language].keywords = this.forms[language].keywords.filter(
      (entry) => entry !== keyword,
    );
  }

  protected valid(): boolean {
    const enabled = LANGUAGES.filter((language) => this.forms[language.code].enabled);

    return (
      enabled.length > 0 &&
      enabled.every(
        (language) =>
          this.forms[language.code].question.trim() !== '' &&
          this.forms[language.code].answer.trim() !== '',
      )
    );
  }

  protected async save(): Promise<void> {
    this.busy.set(true);

    const payload: KbArticleGroupPayload = {
      category_id: this.categoryId,
      inbox_id: this.inboxId,
      audience: this.audience,
      reviewer_notes: this.reviewerNotes.trim() || null,
      translations: {},
    };

    // A blank slug is omitted so the server generates (or keeps) one.
    if (this.slug.trim() !== '') {
      payload.slug = this.slug.trim();
    }

    for (const language of LANGUAGES) {
      const form = this.forms[language.code];

      if (form.enabled) {
        payload.translations[language.code] = {
          question: form.question.trim(),
          answer: form.answer.trim(),
          keywords: form.keywords,
          status: form.status,
        };
      } else if (this.group?.translations[language.code]) {
        // Explicit removal of an existing language version.
        payload.translations[language.code] = null;
      }
    }

    try {
      await firstValueFrom(this.api.saveKbArticleGroup(payload, this.group?.translation_group));
      this.ref.close(true);
    } catch (error) {
      const message =
        (error as { error?: { message?: string } }).error?.message ?? 'Save failed.';
      this.snackBar.open(message, 'Dismiss', { duration: 5000 });
    } finally {
      this.busy.set(false);
    }
  }

  private toForm(language: 'ms' | 'en'): TranslationForm {
    const translation = this.group?.translations[language] ?? null;

    return {
      enabled: this.group === null ? language === 'ms' : translation !== null,
      question: translation?.question ?? '',
      answer: translation?.answer ?? '',
      keywords: translation?.keywords ?? [],
      status: translation?.status ?? 'draft',
    };
  }
}
