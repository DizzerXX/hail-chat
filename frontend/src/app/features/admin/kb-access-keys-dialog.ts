import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { KbAccessKey } from '../../core/api-types';
import { ConfirmService } from '../../core/confirm.service';
import { AdminApiService } from './admin-api.service';

@Component({
  selector: 'app-kb-access-keys-dialog',
  imports: [
    DatePipe,
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  template: `
    <h2 mat-dialog-title>Knowledge Base access keys</h2>
    <mat-dialog-content>
      <p class="hint">
        A key lets kb.js, running inside an internal tool such as a CRM, read agents-only
        articles. The page must be served from one of the key's allowed origins.
      </p>

      @if (createdKey(); as plain) {
        <div class="created" role="status">
          <strong>Copy this key now. It will not be shown again.</strong>
          <div class="key-row">
            <code data-testid="plain-key">{{ plain }}</code>
            <button matButton data-testid="copy-key" (click)="copy(plain)">
              <mat-icon>content_copy</mat-icon>
              Copy
            </button>
            <button matButton data-testid="dismiss-key" (click)="createdKey.set(null)">Done</button>
          </div>
        </div>
      }

      <div class="form">
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>Name</mat-label>
          <input matInput [ngModel]="name()" (ngModelChange)="name.set($event)" maxlength="100" />
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="origins">
          <mat-label>Allowed origins (one per line)</mat-label>
          <textarea
            matInput
            rows="2"
            placeholder="https://crm.example.com"
            [ngModel]="origins()"
            (ngModelChange)="origins.set($event)"
          ></textarea>
        </mat-form-field>
        <button matButton="filled" [disabled]="!canCreate()" (click)="create()">Create key</button>
      </div>

      @for (key of keys(); track key.id) {
        <div class="key" [class.revoked]="key.revoked_at">
          <div class="meta">
            <strong>{{ key.name }}</strong>
            <code>{{ key.key_prefix }}…</code>
            @if (key.revoked_at) {
              <span class="badge">Revoked {{ key.revoked_at | date: 'medium' }}</span>
            }
            <div>{{ key.allowed_origins.join(', ') }}</div>
            <small>
              Last used:
              {{ key.last_used_at ? (key.last_used_at | date: 'medium') : 'never' }}
            </small>
          </div>
          @if (!key.revoked_at) {
            <button matButton (click)="revoke(key)">Revoke</button>
          }
        </div>
      } @empty {
        <p>No access keys yet.</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton mat-dialog-close>Close</button>
    </mat-dialog-actions>
  `,
  styles: `
    .hint {
      margin-top: 0;
    }
    .created {
      border: 1px solid var(--mat-sys-primary, #1976d2);
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 16px;
    }
    .key-row {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-top: 8px;
    }
    .key-row code {
      flex: 1;
      word-break: break-all;
    }
    .form {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      margin-bottom: 16px;
    }
    .origins {
      flex: 1;
    }
    .key {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 8px 0;
      border-top: 1px solid var(--mat-sys-outline-variant, #ddd);
    }
    .key.revoked {
      opacity: 0.6;
    }
    .badge {
      margin-left: 8px;
      font-size: 12px;
    }
  `,
})
export class KbAccessKeysDialog implements OnInit {
  private readonly api = inject(AdminApiService);
  private readonly confirm = inject(ConfirmService);
  private readonly snackBar = inject(MatSnackBar);

  protected readonly keys = signal<KbAccessKey[]>([]);
  protected readonly name = signal('');
  protected readonly origins = signal('');
  protected readonly createdKey = signal<string | null>(null);
  private readonly busy = signal(false);

  async ngOnInit(): Promise<void> {
    await this.load();
  }

  protected canCreate(): boolean {
    return !this.busy() && this.name().trim() !== '' && this.parsedOrigins().length > 0;
  }

  protected async create(): Promise<void> {
    if (!this.canCreate()) {
      return;
    }
    this.busy.set(true);
    try {
      const { data } = await firstValueFrom(
        this.api.createKbAccessKey({
          name: this.name().trim(),
          allowed_origins: this.parsedOrigins(),
        }),
      );
      const { key, ...row } = data;
      this.createdKey.set(key);
      this.keys.update((keys) => [row, ...keys]);
      this.name.set('');
      this.origins.set('');
    } catch (error) {
      this.showError(error, 'Could not create the key.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(plain: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(plain);
      this.snackBar.open('Key copied to clipboard.', undefined, { duration: 2500 });
    } catch {
      this.snackBar.open('Could not copy. Select the key and copy it manually.', 'Dismiss', {
        duration: 5000,
      });
    }
  }

  protected async revoke(key: Pick<KbAccessKey, 'id'>): Promise<void> {
    const confirmed = await this.confirm.ask({
      message: 'Revoke this key? kb.js using it will stop working immediately.',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    try {
      await firstValueFrom(this.api.revokeKbAccessKey(key.id));
    } catch (error) {
      this.showError(error, 'Revoke failed.');
      return;
    }
    await this.load();
  }

  private parsedOrigins(): string[] {
    return this.origins()
      .split(/[\n,\s]+/)
      .map((origin) => origin.trim())
      .filter((origin) => origin !== '');
  }

  private async load(): Promise<void> {
    try {
      this.keys.set((await firstValueFrom(this.api.kbAccessKeys())).data);
    } catch (error) {
      this.showError(error, 'Could not load access keys.');
    }
  }

  private showError(error: unknown, fallback: string): void {
    const errors = (error as { error?: { message?: string; errors?: Record<string, string[]> } }).error;
    const first = errors?.errors ? Object.values(errors.errors)[0]?.[0] : undefined;
    this.snackBar.open(first ?? errors?.message ?? fallback, 'Dismiss', { duration: 5000 });
  }
}
