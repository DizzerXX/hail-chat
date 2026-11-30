import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { ConfirmService } from '../../core/confirm.service';
import { AdminApiService } from './admin-api.service';

interface CategoryRow {
  id: number | null;
  ms: string;
  en: string;
  position: number;
}

@Component({
  selector: 'app-kb-categories-dialog',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  template: `
    <h2 mat-dialog-title>Knowledge Base categories</h2>
    <mat-dialog-content>
      @for (row of rows(); track $index) {
        <div class="row">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Bahasa Malaysia (required)</mat-label>
            <input matInput [(ngModel)]="row.ms" maxlength="80" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>English</mat-label>
            <input matInput [(ngModel)]="row.en" maxlength="80" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="position">
            <mat-label>Position</mat-label>
            <input matInput type="number" min="0" [(ngModel)]="row.position" />
          </mat-form-field>
          <button matButton="filled" [disabled]="row.ms.trim() === ''" (click)="save(row)">
            Save
          </button>
          <button matIconButton (click)="remove(row, $index)" aria-label="Delete category">
            <mat-icon>delete</mat-icon>
          </button>
        </div>
      } @empty {
        <p>No categories yet.</p>
      }
      <button matButton (click)="add()">
        <mat-icon>add</mat-icon>
        Add category
      </button>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton mat-dialog-close>Close</button>
    </mat-dialog-actions>
  `,
  styles: `
    .row {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-bottom: 12px;
    }
    .position {
      width: 90px;
    }
  `,
})
export class KbCategoriesDialog implements OnInit {
  private readonly api = inject(AdminApiService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackBar = inject(MatSnackBar);

  protected readonly rows = signal<CategoryRow[]>([]);

  async ngOnInit(): Promise<void> {
    try {
      const { data } = await firstValueFrom(this.api.kbCategories());
      this.rows.set(
        data.map((category) => ({
          id: category.id,
          ms: category.names.ms ?? '',
          en: category.names.en ?? '',
          position: category.position,
        })),
      );
    } catch (error) {
      this.showError(error, 'Could not load categories.');
    }
  }

  protected add(): void {
    this.rows.update((rows) => [...rows, { id: null, ms: '', en: '', position: rows.length }]);
  }

  protected async save(row: CategoryRow): Promise<void> {
    try {
      const { data } = await firstValueFrom(
        this.api.saveKbCategory(
          { names: { ms: row.ms.trim(), en: row.en.trim() }, position: Number(row.position) || 0 },
          row.id ?? undefined,
        ),
      );
      row.id = data.id;
      this.snackBar.open('Category saved', undefined, { duration: 2000 });
    } catch (error) {
      this.showError(error, 'Save failed.');
    }
  }

  private showError(error: unknown, fallback: string): void {
    const message = (error as { error?: { message?: string } }).error?.message ?? fallback;
    this.snackBar.open(message, 'Dismiss', { duration: 5000 });
  }

  protected async remove(row: CategoryRow, index: number): Promise<void> {
    if (row.id !== null) {
      const confirmed = await this.confirm.ask({
        message: 'Delete this category? Articles in it become uncategorised.',
        danger: true,
      });
      if (!confirmed) {
        return;
      }
      try {
        await firstValueFrom(this.api.deleteKbCategory(row.id));
      } catch (error) {
        this.showError(error, 'Delete failed.');
        return;
      }
    }
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
  }
}
