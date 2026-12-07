import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { firstValueFrom } from 'rxjs';
import { KbCategory, KbArticleGroup, KbInbox, KbArticleStatus, KbAudience } from '../../core/api-types';
import { AdminApiService } from './admin-api.service';
import { ConfirmService } from '../../core/confirm.service';
import { KbAccessKeysDialog } from './kb-access-keys-dialog';
import { KbCategoriesDialog } from './kb-categories-dialog';
import { KbArticleDialog } from './kb-article-dialog';
import { KB_STATUSES, kbStatusLabel } from './kb-status';

@Component({
  selector: 'app-kb-articles',
  imports: [
    DatePipe,
    FormsModule,
    MatButtonModule,
    MatChipsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTableModule,
  ],
  template: `
    <div class="page">
      <div class="page-header">
        <h1>Knowledge Base</h1>
        <span class="spacer"></span>
        <button matButton (click)="manageCategories()">Manage categories</button>
        <button matButton data-testid="access-keys" (click)="manageAccessKeys()">Access keys</button>
        <button matButton="filled" (click)="edit()">
          <mat-icon>add</mat-icon>
          New article
        </button>
      </div>

      <div class="page-filters">
        <mat-form-field appearance="outline" class="search" subscriptSizing="dynamic">
          <mat-label>Search question/answer</mat-label>
          <input matInput [(ngModel)]="search" (keydown.enter)="reload()" />
        </mat-form-field>
        <mat-form-field appearance="outline" class="filter" subscriptSizing="dynamic">
          <mat-label>Status</mat-label>
          <mat-select [(ngModel)]="status" (selectionChange)="reload()">
            <mat-option [value]="null">All statuses</mat-option>
            @for (option of statuses; track option.value) {
              <mat-option [value]="option.value">{{ option.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" class="filter" subscriptSizing="dynamic">
          <mat-label>Category</mat-label>
          <mat-select [(ngModel)]="categoryId" (selectionChange)="reload()">
            <mat-option [value]="null">All categories</mat-option>
            @for (category of categories(); track category.id) {
              <mat-option [value]="category.id">{{ categoryName(category) }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" class="filter" subscriptSizing="dynamic">
          <mat-label>Inbox</mat-label>
          <mat-select [(ngModel)]="inboxId" (selectionChange)="reload()">
            <mat-option [value]="null">All inboxes</mat-option>
            @for (inbox of inboxes(); track inbox.id) {
              <mat-option [value]="inbox.id">{{ inbox.name }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" class="filter" subscriptSizing="dynamic">
          <mat-label>Shown to</mat-label>
          <mat-select [(ngModel)]="audience" data-testid="audience-filter" (selectionChange)="reload()">
            <mat-option [value]="null">Everyone</mat-option>
            <mat-option value="customer">Customers and agents</mat-option>
            <mat-option value="agents">Agents only</mat-option>
          </mat-select>
        </mat-form-field>
        <button matButton class="reset" data-testid="reset-filters" [disabled]="!hasFilters()" (click)="resetFilters()">
          <mat-icon>filter_alt_off</mat-icon>
          Reset filters
        </button>
      </div>

      <table mat-table [dataSource]="groups()">
        <ng-container matColumnDef="question">
          <th mat-header-cell *matHeaderCellDef>Question</th>
          <td mat-cell *matCellDef="let group">
            {{ group.translations.ms?.question || group.translations.en?.question }}
            @if (isTranslating(group)) {
              <mat-chip class="agents-chip" data-testid="translating-chip">Translating</mat-chip>
            }
            @if (group.audience === 'agents') {
              <mat-chip class="agents-chip" data-testid="agents-only-chip">Agents only</mat-chip>
            }
          </td>
        </ng-container>

        <ng-container matColumnDef="category">
          <th mat-header-cell *matHeaderCellDef>Category</th>
          <td mat-cell *matCellDef="let group">
            {{ group.category ? categoryName(group.category) : '' }}
          </td>
        </ng-container>

        <ng-container matColumnDef="inbox">
          <th mat-header-cell *matHeaderCellDef>Inbox</th>
          <td mat-cell *matCellDef="let group">{{ inboxLabel(group.inbox_id) }}</td>
        </ng-container>

        <ng-container matColumnDef="languages">
          <th mat-header-cell *matHeaderCellDef>Languages</th>
          <td mat-cell *matCellDef="let group">
            <mat-chip-set>
              <mat-chip [disabled]="!group.translations.ms" [highlighted]="!!group.translations.ms">
                BM{{ group.translations.ms ? ': ' + statusLabel(group.translations.ms.status) : '' }}
              </mat-chip>
              <mat-chip [disabled]="!group.translations.en" [highlighted]="!!group.translations.en">
                EN{{ group.translations.en ? ': ' + statusLabel(group.translations.en.status) : '' }}
              </mat-chip>
            </mat-chip-set>
          </td>
        </ng-container>

        <ng-container matColumnDef="usage">
          <th mat-header-cell *matHeaderCellDef>Bot hits</th>
          <td mat-cell *matCellDef="let group">{{ group.usage_count }}</td>
        </ng-container>

        <ng-container matColumnDef="updated">
          <th mat-header-cell *matHeaderCellDef>Updated</th>
          <td mat-cell *matCellDef="let group">{{ group.updated_at | date: 'MMM d, y' }}</td>
        </ng-container>

        <ng-container matColumnDef="actions">
          <th mat-header-cell *matHeaderCellDef></th>
          <td mat-cell *matCellDef="let group">
            <button matIconButton (click)="edit(group)" aria-label="Edit">
              <mat-icon>edit</mat-icon>
            </button>
            <button matIconButton (click)="remove(group)" aria-label="Delete">
              <mat-icon>delete</mat-icon>
            </button>
          </td>
        </ng-container>

        <tr mat-header-row *matHeaderRowDef="columns"></tr>
        <tr mat-row *matRowDef="let row; columns: columns"></tr>
      </table>
    </div>
  `,
  styles: `
    /* Inputs share the row so Reset filters stays on it; they wrap only on narrow screens. */
    .search {
      flex: 2 1 220px;
      min-width: 0;
    }
    .filter {
      flex: 1 1 150px;
      min-width: 0;
    }
    .reset {
      flex: none;
    }
    .agents-chip {
      margin-left: 8px;
    }
  `,
})
export class KbArticles implements OnInit {
  private readonly api = inject(AdminApiService);
  private readonly confirm = inject(ConfirmService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);

  protected readonly columns = ['question', 'category', 'inbox', 'languages', 'usage', 'updated', 'actions'];
  protected readonly groups = signal<KbArticleGroup[]>([]);
  protected readonly categories = signal<KbCategory[]>([]);
  protected readonly inboxes = signal<KbInbox[]>([]);
  protected readonly statuses = KB_STATUSES;
  protected readonly statusLabel = kbStatusLabel;
  protected search = '';
  protected status: KbArticleStatus | null = null;
  protected categoryId: number | null = null;
  protected inboxId: number | null = null;
  protected audience: KbAudience | null = null;

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadCategories(), this.loadInboxes(), this.reload()]);
  }

  protected hasFilters(): boolean {
    return (
      this.search !== '' ||
      this.status !== null ||
      this.categoryId !== null ||
      this.inboxId !== null ||
      this.audience !== null
    );
  }

  protected resetFilters(): void {
    this.search = '';
    this.status = null;
    this.categoryId = null;
    this.inboxId = null;
    this.audience = null;
    void this.reload();
  }

  protected isTranslating(group: KbArticleGroup): boolean {
    return Object.values(group.pending_translations ?? {}).some((entry) => entry?.status === 'queued');
  }

  protected categoryName(category: { names: { ms?: string; en?: string } }): string {
    return category.names.en || category.names.ms || '';
  }

  protected manageAccessKeys(): void {
    this.dialog.open(KbAccessKeysDialog, { width: '760px' });
  }

  protected manageCategories(): void {
    this.dialog
      .open(KbCategoriesDialog, { width: '760px' })
      .afterClosed()
      .subscribe(() => {
        void this.loadCategories();
        void this.reload();
      });
  }

  private async loadCategories(): Promise<void> {
    try {
      this.categories.set((await firstValueFrom(this.api.kbCategories())).data);
    } catch {
      this.snackBar.open('Could not load categories.', 'Dismiss', { duration: 5000 });
    }
  }

  private async loadInboxes(): Promise<void> {
    try {
      this.inboxes.set((await firstValueFrom(this.api.kbInboxes())).data);
    } catch {
      this.snackBar.open('Could not load inboxes.', 'Dismiss', { duration: 5000 });
    }
  }

  protected inboxLabel(inboxId: number | null): string {
    if (inboxId === null) {
      return 'All inboxes';
    }

    return this.inboxes().find((inbox) => inbox.id === inboxId)?.name ?? `Inbox #${inboxId}`;
  }

  protected edit(group?: KbArticleGroup): void {
    this.dialog
      .open(KbArticleDialog, { data: group ?? null, width: '640px' })
      .afterClosed()
      .subscribe((saved) => {
        if (saved) {
          void this.reload();
        }
      });
  }

  protected async remove(group: KbArticleGroup): Promise<void> {
    if ((await this.confirm.ask({ message: 'Delete this article in all languages?', danger: true }))) {
      await firstValueFrom(this.api.deleteKbArticleGroup(group.translation_group));
      await this.reload();
    }
  }

  protected async reload(): Promise<void> {
    const response = await firstValueFrom(
      this.api.kbArticleGroups({
        search: this.search || undefined,
        status: this.status ?? undefined,
        category_id: this.categoryId ?? undefined,
        inbox_id: this.inboxId ?? undefined,
        audience: this.audience ?? undefined,
      }),
    );
    this.groups.set(response.data);
  }
}
