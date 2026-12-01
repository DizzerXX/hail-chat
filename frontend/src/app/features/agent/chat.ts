import { DatePipe } from '@angular/common';
import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatBadgeModule } from '@angular/material/badge';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AdminApiService } from '../admin/admin-api.service';
import { ConfirmService } from '../../core/confirm.service';
import { firstValueFrom } from 'rxjs';
import {
  CannedResponse,
  ContactHistory,
  Conversation,
  ConversationEvent,
  Message,
} from '../../core/api-types';
import { AppConfigService } from '../../core/app-config.service';
import { AuthService } from '../../core/auth.service';
import { EchoService } from '../../core/echo.service';
import { NotificationService } from '../../core/notification.service';
import { AgentApiService } from './agent-api.service';
import { KbTab } from './kb-tab';
import { RerouteDialog, RerouteTarget } from './reroute-dialog';

@Component({
  selector: 'app-chat',
  imports: [
    DatePipe,
    FormsModule,
    KbTab,
    MatBadgeModule,
    MatButtonModule,
    MatDialogModule,
    MatIconModule,
    MatMenuModule,
    MatProgressBarModule,
    MatSnackBarModule,
    MatTabsModule,
    MatTooltipModule,
    RouterLink,
  ],
  template: `
    @if (loadError(); as message) {
      <div class="load-error">
        <mat-icon>lock</mat-icon>
        <h3>{{ message }}</h3>
      </div>
    } @else if (conversation(); as conversation) {
      <div class="workspace">
        <section
          class="chat"
          (dragover)="onDragOver($event)"
          (dragleave)="onDragLeave($event)"
          (drop)="onDrop($event)"
        >
          @if (dragActive()) {
            <div class="drop-overlay">
              <mat-icon>upload_file</mat-icon>
              <span>Drop to upload</span>
            </div>
          }
          <header>
            <span class="avatar header-avatar">{{ visitorInitial() }}</span>
            <div class="who">
              <h2>{{ conversation.visitor.name || 'Anonymous visitor' }}</h2>
              <span class="sub">
                # {{ conversation.inbox?.name }} · {{ conversation.language.toUpperCase() }}
                <span class="status-pill" [class]="conversation.status">{{
                  statusLabel(conversation.status)
                }}</span>
              </span>
            </div>
            <span class="spacer"></span>

            @if (
              conversation.status === 'awaiting_acceptance' &&
              isAgent() &&
              auth.hasPermission('conversations.accept')
            ) {
              <button matButton="filled" (click)="accept()">Accept</button>
            }
            @if (auth.hasPermission('conversations.assign') && isOpen()) {
              <button matIconButton matTooltip="Reroute" (click)="reroute()">
                <mat-icon>alt_route</mat-icon>
              </button>
            }
            @if (isOpen() && auth.hasPermission('conversations.close') && !hideClose()) {
              <button matIconButton matTooltip="Close conversation" (click)="close()">
                <mat-icon>task_alt</mat-icon>
              </button>
            }
          </header>

          @if (idleBanner(); as note) {
            <div class="idle-banner" [class.warn]="note.sound === 'warning'">
              <mat-icon>{{
                note.sound === 'warning' ? 'notifications_active' : 'schedule'
              }}</mat-icon>
              <div class="idle-text">
                <strong>{{ note.title }}</strong>
                <span>{{ note.body }}</span>
              </div>
              @if (followUpText(); as text) {
                <button matButton class="follow-up" (click)="sendFollowUp(text)">
                  Send follow-up
                </button>
              }
              <button matIconButton (click)="notifications.dismiss()" aria-label="Dismiss">
                <mat-icon>close</mat-icon>
              </button>
            </div>
          }

          @if (busy()) {
            <mat-progress-bar mode="indeterminate" />
          }

          <main #thread>
            @for (message of messages(); track message.id) {
              @if (message.sender_type === 'system') {
                <div class="system">{{ message.body }}</div>
              } @else if (message.sender_type === 'note') {
                <div class="note-msg">
                  <div class="note-head">
                    <mat-icon>sticky_note_2</mat-icon>
                    Internal note · {{ message.agent?.display_name }} ·
                    {{ message.created_at | date: 'h:mm a' }}
                  </div>
                  <div class="note-body">{{ message.body }}</div>
                </div>
              } @else {
                <div class="row" [class.own]="message.sender_type === 'agent'">
                  <span
                    class="avatar msg-avatar"
                    [class.bot]="message.sender_type === 'bot'"
                    [class.agent]="message.sender_type === 'agent'"
                  >
                    @if (message.sender_type === 'bot') {
                      <mat-icon>smart_toy</mat-icon>
                    } @else {
                      {{ senderInitial(message) }}
                    }
                  </span>

                  <div class="bubble" [class]="message.sender_type">
                    <div class="head">
                      <span class="time">{{ message.created_at | date: 'h:mm a' }}</span>
                      @if (canTranslate(message)) {
                        <button
                          class="translate-btn"
                          [matMenuTriggerFor]="translateMenu"
                          [matMenuTriggerData]="{ message: message }"
                          matTooltip="Translate"
                          aria-label="Translate message"
                        >
                          <mat-icon>translate</mat-icon>
                        </button>
                      }
                    </div>
                    @if (message.body) {
                      <div class="body">{{ message.body }}</div>
                    }
                    @for (att of message.attachments ?? []; track att.id) {
                      @if (att.is_image) {
                        <a class="att-image" [href]="att.url" target="_blank" rel="noopener">
                          <img [src]="att.url" [alt]="att.name" loading="lazy" />
                        </a>
                      } @else {
                        <a class="att-file" [href]="att.url" target="_blank" rel="noopener">
                          <mat-icon>description</mat-icon>
                          <span class="att-name">{{ att.name }}</span>
                          <span class="att-size">{{ formatSize(att.size) }}</span>
                        </a>
                      }
                    }
                    @for (entry of translationsOf(message); track entry.lang) {
                      <div class="translation">
                        {{ entry.lang.toUpperCase() }} · {{ entry.text }}
                      </div>
                    }
                  </div>
                </div>
              }
            }

            <!-- One menu for every bubble; the message arrives as menu data. -->
            <mat-menu #translateMenu="matMenu">
              <ng-template matMenuContent let-message="message">
                @for (language of languages; track language.code) {
                  <button mat-menu-item (click)="translateMessage(message, language.code)">
                    {{ language.label }}
                  </button>
                }
              </ng-template>
            </mat-menu>

            @if (visitorTyping()) {
              <div class="typing-indicator">
                {{ conversation.visitor.name || 'Visitor' }} is typing
                <span class="dots"><span></span><span></span><span></span></span>
              </div>
            }
          </main>

          <footer [class.note-mode]="noteMode()">
            <button
              matIconButton
              [matMenuTriggerFor]="cannedMenu"
              (click)="loadCanned()"
              matTooltip="Canned responses"
              aria-label="Canned responses"
              [disabled]="!canSend()"
            >
              <mat-icon>post_add</mat-icon>
            </button>
            <mat-menu #cannedMenu="matMenu" class="quick-replies">
              @for (canned of cannedResponses(); track canned.id) {
                <button mat-menu-item (click)="useCanned(canned)">
                  <span class="canned-title">{{ canned.title }}</span>
                </button>
              } @empty {
                <button mat-menu-item disabled>No canned responses</button>
              }
            </mat-menu>

            <button
              matIconButton
              (click)="fileInput.click()"
              matTooltip="Attach a file"
              aria-label="Attach a file"
              [disabled]="!canSend() || uploading()"
            >
              <mat-icon>attach_file</mat-icon>
            </button>
            <input
              #fileInput
              type="file"
              hidden
              accept="image/jpeg,image/png,image/gif,image/webp,application/pdf"
              (change)="onFilePicked($event)"
            />
            @if (uploadProgress(); as p) {
              <span class="upload-progress">Uploading {{ p.done }} of {{ p.total }}…</span>
            }

            <button
              matIconButton
              (click)="noteMode.set(!noteMode())"
              [matTooltip]="noteMode() ? 'Switch to reply' : 'Add an internal note'"
              aria-label="Toggle internal note"
              [class.note-active]="noteMode()"
              [disabled]="!canSend()"
            >
              <mat-icon>{{ noteMode() ? 'chat' : 'sticky_note_2' }}</mat-icon>
            </button>

            <textarea
              rows="1"
              placeholder="{{
                noteMode() ? 'Internal note — the visitor will not see this' : composerPlaceholder()
              }}"
              [(ngModel)]="draft"
              (ngModelChange)="onTyping()"
              (keydown.enter)="onEnter($event)"
              (paste)="onPaste($event)"
              [disabled]="!canSend()"
            ></textarea>

            @if (appConfig.translation().enabled && !noteMode()) {
              <button
                matIconButton
                [matMenuTriggerFor]="draftMenu"
                [disabled]="!canSend() || !draft.trim()"
                matTooltip="Translate draft"
                aria-label="Translate draft"
              >
                <mat-icon>translate</mat-icon>
              </button>
              <mat-menu #draftMenu="matMenu">
                @for (language of languages; track language.code) {
                  <button mat-menu-item (click)="translateDraft(language.code)">
                    {{ language.label }}
                  </button>
                }
              </mat-menu>
            }

            <button class="send" (click)="send()" [disabled]="!canSend() || !draft.trim()">
              {{ noteMode() ? 'NOTE' : 'SEND' }}
            </button>
          </footer>
        </section>

        <aside class="details">
          <mat-tab-group
            [selectedIndex]="tabIndex()"
            (selectedIndexChange)="tabIndex.set($event)"
            [disablePagination]="true"
            [preserveContent]="true"
          >
            <mat-tab label="Details">
              <div class="tab-pad">
          <h3>Details</h3>

          <div class="timer" [class.ended]="!isOpen()">
            <mat-icon>{{ isOpen() ? 'timer' : 'timer_off' }}</mat-icon>
            <span class="value">{{ elapsed() }}</span>
            <span class="timer-label">{{ isOpen() ? 'Duration' : 'Total time' }}</span>
          </div>

          @if (embedded() && idle(); as idle) {
            <div
              class="timer idle-timer"
              [class.you]="idle.waitingOn === 'you'"
              [class.closing]="idle.closing"
            >
              <mat-icon>hourglass_top</mat-icon>
              <span class="value">{{ mmss(idle.idleSeconds) }}</span>
              <span class="timer-label">
                Idle · waiting on {{ idle.waitingOn }}
                @if (!idle.closing) {
                  <br />{{ idle.nextLabel }} in ~{{ mmss(idle.nextIn) }}
                } @else {
                  <br />closing…
                }
              </span>
            </div>
          }

          <div class="visitor-card">
            <span class="avatar detail-avatar">{{ visitorInitial() }}</span>
            <div>
              <strong>{{ conversation.visitor.name || 'Anonymous visitor' }}</strong>
              <span class="muted-line">Visitor</span>
            </div>
          </div>

          <dl>
            @if (conversation.visitor.email) {
              <dt>Email</dt>
              <dd>{{ conversation.visitor.email }}</dd>
            }
            @if (conversation.visitor.phone) {
              <dt>Phone</dt>
              <dd>{{ conversation.visitor.phone }}</dd>
            }
            @for (field of visitorFields(); track field.key) {
              <dt>{{ field.label }}</dt>
              <dd>{{ field.value }}</dd>
            }
            <dt>Inbox</dt>
            <dd># {{ conversation.inbox?.name }}</dd>
            <dt>Language</dt>
            <dd>{{ conversation.language.toUpperCase() }}</dd>
            @if (conversation.team) {
              <dt>Team</dt>
              <dd>{{ conversation.team.name }}</dd>
            }
            @if (conversation.assigned_agent) {
              <dt>Agent</dt>
              <dd>{{ conversation.assigned_agent.display_name }}</dd>
            }
            <dt>Started</dt>
            <dd>{{ conversation.created_at | date: 'MMM d, h:mm a' }}</dd>
            @if (conversation.closed_at) {
              <dt>Closed</dt>
              <dd>{{ conversation.closed_at | date: 'MMM d, h:mm a' }}</dd>
            }
          </dl>

          @if (cmsRedirectUrl(); as cmsUrl) {
            <button matButton="filled" class="cms-redirect" (click)="openCms(cmsUrl)">
              <mat-icon>arrow_forward</mat-icon>
              Open CMS
            </button>
          } @else if (conversation.inbox?.cms_url; as cmsUrl) {
            <a class="cms-link" [href]="cmsUrl" target="_blank" rel="noopener">
              <mat-icon>open_in_new</mat-icon>
              Open CMS
            </a>
          }

          @if (conversation.activity?.length) {
            <div class="activity">
              <h4>Activity</h4>
              <ol class="timeline">
                @for (event of conversation.activity!; track $index) {
                  <li [class]="'ev ev-' + event.type">
                    <mat-icon>{{ activityIcon(event) }}</mat-icon>
                    <div class="ev-text">
                      <span class="ev-label">{{ activityLabel(event) }}</span>
                      <span class="ev-time">{{ event.created_at | date: 'MMM d, h:mm a' }}</span>
                    </div>
                  </li>
                }
              </ol>
            </div>
          }

          @if (history()?.conversations?.length) {
            <div class="history">
              <h4>Previous conversations ({{ history()!.conversations.length }})</h4>
              @for (past of history()!.conversations; track past.uuid) {
                <a class="history-item" [routerLink]="['/agent/chat', past.uuid]">
                  <span class="hist-inbox">{{ past.inbox }}</span>
                  <span class="hist-meta">
                    {{ past.created_at | date: 'MMM d, y' }} · {{ statusLabel(past.status) }}
                  </span>
                </a>
              }
            </div>
          }

          @if (auth.hasPermission('conversations.delete')) {
            <button
              matButton
              class="delete-conversation"
              [disabled]="deleting()"
              (click)="deleteConversation()"
            >
              <mat-icon>delete</mat-icon>
              Delete conversation
            </button>
          }
              </div>
            </mat-tab>
            @if (auth.hasPermission('kb.view')) {
              <mat-tab>
                <ng-template mat-tab-label>
                  <span [matBadge]="kbHint()" [matBadgeHidden]="kbHint() === 0" matBadgeOverlap="false">KBase</span>
                </ng-template>
                <div class="tab-pad">
                  <app-kb-tab
                    [conversation]="conversation"
                    [canInsert]="canSend()"
                    [active]="tabIndex() === 1"
                    (insert)="insertAnswer($event)"
                    (sent)="appendSentMessage($event)"
                  />
                </div>
              </mat-tab>
            }
          </mat-tab-group>
        </aside>
      </div>
    }
  `,
  styles: `
    :host {
      flex: 1;
      min-height: 0;
      display: flex;
    }
    .workspace {
      flex: 1;
      min-width: 0;
      display: flex;
      gap: 16px;
      padding: 16px;
    }
    .chat {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      background: var(--tde-panel);
      border-radius: 14px;
      box-shadow: 0 1px 3px rgba(24, 39, 75, 0.06);
      overflow: hidden;
      position: relative;
    }
    .upload-progress {
      align-self: center;
      font-size: 12px;
      color: var(--tde-muted);
      white-space: nowrap;
    }
    .drop-overlay {
      position: absolute;
      inset: 0;
      z-index: 5;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      background: color-mix(in srgb, var(--tde-panel) 82%, transparent);
      border: 2px dashed var(--tde-accent);
      border-radius: 14px;
      color: var(--tde-accent);
      font-weight: 600;
      pointer-events: none;

      mat-icon {
        width: 40px;
        height: 40px;
        font-size: 40px;
      }
    }
    header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--tde-border);

      h2 {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
      }
    }
    .who {
      min-width: 0;
    }
    .sub {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--tde-muted);
    }
    .idle-banner {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--tde-border);
      background: var(--tde-accent-soft);
      color: var(--tde-accent);

      &.warn {
        background: #fdf1de;
        color: #c07d1c;
      }
      .idle-text {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        line-height: 1.3;

        strong {
          font-size: 13px;
        }
        span {
          font-size: 12.5px;
          opacity: 0.85;
        }
      }
      button {
        color: inherit;
      }
      .follow-up {
        flex-shrink: 0;
        background: rgba(255, 255, 255, 0.65);
        font-size: 12.5px;
        font-weight: 500;
      }
    }
    .status-pill {
      padding: 1px 8px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 500;
      background: var(--tde-bubble);
      color: var(--tde-muted);

      &.active {
        background: #e4f8ee;
        color: #1e9e5a;
      }
      &.awaiting_acceptance {
        background: #fdf1de;
        color: #c07d1c;
      }
      &.bot,
      &.pending {
        background: #efeafd;
        color: #7a5df0;
      }
    }
    .avatar {
      display: grid;
      place-items: center;
      border-radius: 50%;
      background: #7c9ef3;
      color: #fff;
      font-weight: 500;
      flex-shrink: 0;
    }
    .header-avatar,
    .detail-avatar {
      width: 38px;
      height: 38px;
      font-size: 15px;
    }
    main {
      flex: 1;
      overflow-y: auto;
      padding: 20px 22px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .row {
      display: flex;
      align-items: flex-end;
      gap: 10px;

      &.own {
        flex-direction: row-reverse;
      }
    }
    .msg-avatar {
      width: 32px;
      height: 32px;
      font-size: 13px;

      &.bot {
        background: #b39cf5;

        mat-icon {
          font-size: 18px;
          width: 18px;
          height: 18px;
        }
      }
      &.agent {
        background: #39445a;
      }
    }
    .bubble {
      max-width: 62%;
      padding: 10px 14px 11px;
      border-radius: 12px;
      background: var(--tde-bubble);

      .head {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 3px;
        font-size: 11px;
        color: var(--tde-muted);
      }
      .time {
        white-space: nowrap;
      }
      .body {
        font-size: 13.5px;
        line-height: 1.45;
        white-space: pre-wrap;
        word-break: break-word;
      }
    }
    .bubble.agent {
      background: var(--tde-agent-bubble);
      color: #fff;

      .head {
        color: rgba(255, 255, 255, 0.75);
      }
      .translation {
        border-color: rgba(255, 255, 255, 0.3);
        color: rgba(255, 255, 255, 0.85);
      }
    }
    .bubble.bot {
      border: 1px dashed #d5dbe5;
      background: #fbfcfe;
    }
    .system {
      align-self: center;
      font-size: 12px;
      color: var(--tde-muted);
    }
    .typing-indicator {
      align-self: flex-start;
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-style: italic;
      color: var(--tde-muted);

      .dots {
        display: inline-flex;
        gap: 3px;

        span {
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background: var(--tde-muted);
          animation: tde-typing 1.2s infinite ease-in-out;
        }
        span:nth-child(2) {
          animation-delay: 0.2s;
        }
        span:nth-child(3) {
          animation-delay: 0.4s;
        }
      }
    }
    @keyframes tde-typing {
      0%,
      60%,
      100% {
        opacity: 0.3;
      }
      30% {
        opacity: 1;
      }
    }
    .note-msg {
      align-self: stretch;
      background: #fdf6e3;
      border: 1px solid #f0e2b6;
      border-left: 3px solid #d9a441;
      border-radius: 8px;
      padding: 8px 12px;

      .note-head {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 600;
        color: #a9791d;
        margin-bottom: 3px;

        mat-icon {
          font-size: 15px;
          width: 15px;
          height: 15px;
        }
      }
      .note-body {
        font-size: 13px;
        line-height: 1.45;
        white-space: pre-wrap;
        word-break: break-word;
        color: #6b5410;
      }
    }
    .translation {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px dashed #d5dbe5;
      font-size: 12.5px;
      font-style: italic;
      color: var(--tde-muted);
    }
    .att-image {
      display: block;
      margin-top: 6px;

      img {
        max-width: 240px;
        max-height: 240px;
        border-radius: 8px;
        display: block;
      }
    }
    .att-file {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-top: 6px;
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(24, 39, 75, 0.06);
      color: inherit;
      text-decoration: none;
      font-size: 12.5px;

      mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
      .att-size {
        opacity: 0.7;
        font-size: 11px;
      }
    }
    .bubble.agent .att-file {
      background: rgba(255, 255, 255, 0.18);
    }
    .translate-btn {
      border: 0;
      padding: 0;
      background: none;
      cursor: pointer;
      color: inherit;
      display: inline-flex;

      mat-icon {
        font-size: 15px;
        width: 15px;
        height: 15px;
      }
    }
    footer {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px 14px;
      border-top: 1px solid var(--tde-border);

      &.note-mode {
        background: #fdf6e3;
      }
      .note-active {
        color: #d9a441;
      }

      textarea {
        flex: 1;
        resize: none;
        border: 0;
        outline: 0;
        font: inherit;
        font-size: 13.5px;
        padding: 10px 4px;
        background: none;
        color: var(--tde-ink);
        max-height: 120px;

        &::placeholder {
          color: var(--tde-muted);
        }
      }
    }
    .send {
      border: 0;
      cursor: pointer;
      padding: 10px 22px;
      border-radius: 8px;
      background: var(--tde-accent);
      color: #fff;
      font-size: 12.5px;
      font-weight: 600;
      letter-spacing: 0.6px;

      &:disabled {
        background: #c3d4ef;
        cursor: default;
      }
    }
    footer.note-mode .send {
      background: #d9a441;
    }
    .history,
    .activity {
      margin-top: 20px;
      border-top: 1px solid var(--tde-border);
      padding-top: 14px;

      h4 {
        margin: 0 0 8px;
        font-size: 12px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        color: var(--tde-muted);
      }
    }
    .timeline {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;

      .ev {
        display: flex;
        align-items: flex-start;
        gap: 8px;

        mat-icon {
          font-size: 18px;
          width: 18px;
          height: 18px;
          margin-top: 1px;
          color: var(--tde-muted);
          flex-shrink: 0;
        }
        &.ev-transferred mat-icon {
          color: var(--tde-accent);
        }
        &.ev-abandoned mat-icon {
          color: #c77700;
        }
        &.ev-closed mat-icon {
          color: #1e9e5a;
        }
      }
      .ev-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .ev-label {
        font-size: 13px;
        line-height: 1.35;
        word-break: break-word;
      }
      .ev-time {
        font-size: 11px;
        color: var(--tde-muted);
      }
    }
    .delete-conversation {
      margin-top: 20px;
      color: var(--tde-red);
    }
    .history-item {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 7px 9px;
      border-radius: 8px;
      text-decoration: none;
      color: var(--tde-ink);

      &:hover {
        background: var(--tde-bubble);
      }
      .hist-inbox {
        font-size: 12.5px;
        font-weight: 500;
      }
      .hist-meta {
        font-size: 11px;
        color: var(--tde-muted);
      }
    }
    .details {
      width: 260px;
      flex-shrink: 0;
      background: var(--tde-panel);
      border-radius: 14px;
      box-shadow: 0 1px 3px rgba(24, 39, 75, 0.06);
      overflow-y: auto;

      h3 {
        margin: 0 0 16px;
        font-size: 15px;
        font-weight: 600;
      }
    }
    .tab-pad {
      padding: 16px 20px 20px;
    }
    .timer {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 16px;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--tde-accent-soft);
      color: var(--tde-accent);

      mat-icon {
        font-size: 20px;
        width: 20px;
        height: 20px;
      }
      .value {
        font-size: 20px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        line-height: 1;
      }
      .timer-label {
        margin-left: auto;
        font-size: 11px;
        font-weight: 500;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        opacity: 0.8;
      }
      &.ended {
        background: var(--tde-bubble);
        color: var(--tde-muted);
      }
    }
    .idle-timer {
      margin-top: -6px;
      /* Waiting on the customer (warn/auto-close path) — amber. */
      background: rgba(245, 158, 11, 0.14);
      color: #c77700;

      /* Waiting on the agent to reply — neutral accent. */
      &.you {
        background: var(--tde-accent-soft);
        color: var(--tde-accent);
      }
      /* Past the close threshold — auto-closing now. */
      &.closing {
        background: rgba(220, 38, 38, 0.14);
        color: #dc2626;
      }
      .timer-label {
        text-transform: none;
        letter-spacing: 0;
        text-align: right;
        line-height: 1.35;
        opacity: 0.9;
      }
    }
    .visitor-card {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;

      strong {
        display: block;
        font-size: 13.5px;
        font-weight: 600;
      }
    }
    .muted-line {
      font-size: 12px;
      color: var(--tde-muted);
    }
    dl {
      margin: 0;
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 8px 14px;
      font-size: 12.5px;

      dt {
        color: var(--tde-muted);
      }
      dd {
        margin: 0;
        word-break: break-word;
      }
    }
    .cms-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-top: 18px;
      font-size: 12.5px;
      font-weight: 500;
      color: var(--tde-accent);
      text-decoration: none;

      mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
      }
    }
    .cms-redirect {
      width: 100%;
      margin-top: 18px;
    }
    .load-error {
      flex: 1;
      display: grid;
      place-content: center center;
      justify-items: center;
      gap: 10px;
      padding: 24px;
      color: var(--tde-muted);

      mat-icon {
        font-size: 40px;
        width: 40px;
        height: 40px;
      }
      h3 {
        margin: 0;
        font-weight: 500;
        color: var(--tde-ink);
      }
    }
    .canned-title {
      max-width: 420px;
      overflow: hidden;
      text-overflow: ellipsis;
      display: block;
    }
    @media (max-width: 1100px) {
      .details {
        display: none;
      }
    }
  `,
})
export class Chat implements OnInit, OnDestroy {
  protected readonly auth = inject(AuthService);
  protected readonly appConfig = inject(AppConfigService);
  private readonly api = inject(AgentApiService);
  private readonly echoService = inject(EchoService);
  protected readonly notifications = inject(NotificationService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly adminApi = inject(AdminApiService);
  private readonly confirm = inject(ConfirmService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  protected readonly deleting = signal(false);

  private readonly thread = viewChild<ElementRef<HTMLElement>>('thread');

  /**
   * Embedded mode (the MiCC Ignite panel) claims the conversation on arrival,
   * since the agent already accepted the work item in Ignite. Never do this on
   * the normal route, or a supervisor browsing the queue would silently take
   * whatever they open.
   */
  readonly embedded = input(false);

  protected readonly conversation = signal<Conversation | null>(null);
  protected readonly messages = signal<Message[]>([]);
  protected readonly visitorTyping = signal(false);
  protected readonly tabIndex = signal(0);
  private readonly kbTab = viewChild(KbTab);
  protected readonly kbHint = computed(() => this.kbTab()?.hint() ?? 0);
  protected readonly cannedResponses = signal<CannedResponse[]>([]);
  protected readonly noteMode = signal(false);
  protected readonly history = signal<ContactHistory | null>(null);
  protected readonly busy = signal(false);
  protected readonly uploading = signal(false);
  protected readonly uploadProgress = signal<{ done: number; total: number } | null>(null);
  protected readonly dragActive = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected draft = '';

  private uuid = '';
  private typingTimer: ReturnType<typeof setTimeout> | null = null;
  private typingActive = false;
  private visitorTypingTimer: ReturnType<typeof setTimeout> | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;
  private poller: ReturnType<typeof setInterval> | null = null;
  private wasOffline = false;

  protected readonly isOpen = computed(() => {
    const status = this.conversation()?.status;
    return status !== undefined && status !== 'closed' && status !== 'abandoned';
  });

  /**
   * Replying, accepting and typing signals all act *as* an agent, so accounts
   * without an agent profile (a plain admin, say) can view and close but not
   * take part in the conversation.
   */
  protected readonly isAgent = computed(() => this.auth.user()?.agent != null);

  /**
   * In the Ignite embed for a Mitel inbox, resolution happens in Ignite — the
   * agent resolves the MiCC case there, and TDEChat must not offer its own
   * Close, which would only close TDEChat's record and confuse the two.
   */
  protected readonly hideClose = computed(
    () => this.embedded() && this.conversation()?.inbox?.channel_type === 'mitel_openmedia',
  );

  /**
   * In the embed, once the conversation has ended (resolved in Ignite or
   * abandoned), offer a button that navigates the embed tab to the inbox's CMS
   * URL — so the agent can log the case where the chat used to be.
   */
  protected readonly cmsRedirectUrl = computed(() =>
    this.embedded() && !this.isOpen() ? (this.conversation()?.inbox?.cms_url ?? null) : null,
  );

  /**
   * The embed has no nav-rail badge, so idle prompts for the conversation on
   * screen surface as a dismissible banner here instead.
   */
  protected readonly idleBanner = computed(() => {
    const note = this.notifications.latest();
    return this.embedded() && note?.conversation_uuid === this.conversation()?.uuid ? note : null;
  });

  /**
   * Mitel gets no auto-message, so the customer-idle banner offers the agent a
   * one-click follow-up (the suggested "still there?" text) when they can send.
   */
  protected readonly followUpText = computed(() => {
    const note = this.idleBanner();
    return note?.type === 'customer_idle' && note.follow_up && this.canSend()
      ? note.follow_up
      : null;
  });

  protected readonly canSend = computed(() => {
    const conversation = this.conversation();
    return (
      this.isAgent() &&
      conversation?.status === 'active' &&
      (conversation.assigned_agent?.id === this.auth.user()?.agent?.id ||
        this.auth.hasPermission('conversations.assign'))
    );
  });

  protected readonly visitorInitial = computed(() =>
    (this.conversation()?.visitor.name || 'A').charAt(0).toUpperCase(),
  );

  /** Custom pre-chat answers the visitor gave, stored self-describing in meta. */
  protected readonly visitorFields = computed(() => {
    const meta = this.conversation()?.meta as
      { fields?: { key: string; label: string; value: string }[] } | null | undefined;
    return Array.isArray(meta?.fields) ? meta.fields : [];
  });

  /** Ticks every second so the details-card timer stays live while open. */
  private readonly now = signal(Date.now());

  /**
   * Elapsed time since the conversation started, counting up while it is open
   * and frozen at its closed time once it ends.
   */
  protected readonly elapsed = computed(() => {
    const conversation = this.conversation();
    if (conversation === null) {
      return '';
    }

    const start = new Date(conversation.created_at).getTime();
    const end = conversation.closed_at ? new Date(conversation.closed_at).getTime() : this.now();
    const total = Math.max(0, Math.floor((end - start) / 1000));

    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n: number) => n.toString().padStart(2, '0');

    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  });

  /**
   * A live mirror of the backend IdleSweepJob: whose turn it is, how long the
   * conversation has been idle, and what fires next. Purely diagnostic — the
   * sweep runs once a minute on whole-minute thresholds, so the actual action
   * lands on the next minute boundary after the countdown hits zero.
   */
  protected readonly idle = computed(() => {
    const conversation = this.conversation();
    const idleCfg = this.appConfig.config()?.idle;

    // Only meaningful while a standalone conversation is open with idle on.
    if (
      conversation === null ||
      !this.isOpen() ||
      !idleCfg?.enabled ||
      conversation.inbox?.channel_type === 'mitel_openmedia'
    ) {
      return null;
    }

    // Last *real* (visitor/agent) message time — bot/system/note don't count,
    // exactly as the sweep decides whose turn it is.
    let lastVisitor = 0;
    let lastAgent = 0;
    for (const message of this.messages()) {
      const at = new Date(message.created_at).getTime();
      if (message.sender_type === 'visitor') {
        lastVisitor = Math.max(lastVisitor, at);
      } else if (message.sender_type === 'agent') {
        lastAgent = Math.max(lastAgent, at);
      }
    }
    if (lastVisitor === 0 && lastAgent === 0) {
      return null;
    }

    const agentsTurn = lastVisitor > 0 && (lastAgent === 0 || lastVisitor > lastAgent);
    const turnAt = agentsTurn ? lastVisitor : lastAgent;
    const idleSeconds = Math.max(0, Math.floor((this.now() - turnAt) / 1000));

    if (agentsTurn) {
      // Waiting on the agent — the sweep nudges every agent_idle interval.
      const interval = Math.max(1, idleCfg.agent_idle_minutes) * 60;
      return {
        waitingOn: 'you',
        idleSeconds,
        nextLabel: 'next nudge',
        nextIn: interval - (idleSeconds % interval),
        closing: false,
      };
    }

    // Waiting on the customer — warn1, warn2, then auto-close.
    const warn1 = idleCfg.customer_warn1_minutes * 60;
    const warn2 = idleCfg.customer_warn2_minutes * 60;
    const close = idleCfg.customer_close_minutes * 60;

    let nextLabel: string;
    let nextAt: number;
    if (idleSeconds < warn1) {
      [nextLabel, nextAt] = ['1st warning', warn1];
    } else if (idleSeconds < warn2) {
      [nextLabel, nextAt] = ['2nd warning', warn2];
    } else if (idleSeconds < close) {
      [nextLabel, nextAt] = ['auto-close', close];
    } else {
      [nextLabel, nextAt] = ['auto-close', idleSeconds];
    }

    return {
      waitingOn: 'customer',
      idleSeconds,
      nextLabel,
      nextIn: Math.max(0, nextAt - idleSeconds),
      closing: idleSeconds >= close,
    };
  });

  /** Seconds → m:ss for the idle readout. */
  protected mmss(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  protected readonly composerPlaceholder = computed(() => {
    const conversation = this.conversation();

    if (this.canSend()) {
      return `Message # ${conversation?.inbox?.name ?? ''}`;
    }

    if (!this.isAgent()) {
      return 'This account has no agent profile, so it cannot reply';
    }

    const holder = conversation?.assigned_agent;
    if (holder && holder.id !== this.auth.user()?.agent?.id) {
      return `Handled by ${holder.display_name}`;
    }

    return conversation?.status === 'closed' || conversation?.status === 'abandoned'
      ? 'This conversation is closed'
      : 'Accept the conversation to reply';
  });

  constructor() {
    effect(() => {
      this.messages();
      queueMicrotask(() => this.scrollToBottom());
    });

    // Realtime is Reverb-first; when the socket drops, poll the open
    // conversation over HTTP so the agent never sits in silent dead air, and
    // reconcile once the moment it reconnects.
    effect(() => {
      if (this.echoService.connected()) {
        this.stopPolling();
        if (this.wasOffline) {
          this.wasOffline = false;
          void this.poll();
        }
      } else {
        this.wasOffline = true;
        this.startPolling();
      }
    });
  }

  ngOnInit(): void {
    // The sidebar keeps this component alive across conversations, so react
    // to every uuid change rather than reading the snapshot once.
    this.route.paramMap.subscribe((params) => {
      const uuid = params.get('uuid') ?? '';
      if (uuid !== this.uuid) {
        void this.switchTo(uuid);
      }
    });

    void this.appConfig.load();
    this.clock = setInterval(() => this.now.set(Date.now()), 1000);
  }

  ngOnDestroy(): void {
    if (this.clock !== null) {
      clearInterval(this.clock);
    }
    if (this.visitorTypingTimer !== null) {
      clearTimeout(this.visitorTypingTimer);
    }
    this.stopPolling();
    this.leaveChannels();
  }

  private startPolling(): void {
    this.poller ??= setInterval(() => void this.poll(), 4000);
  }

  private stopPolling(): void {
    if (this.poller !== null) {
      clearInterval(this.poller);
      this.poller = null;
    }
  }

  /**
   * Refetch the conversation and append any messages we haven't seen. Merging
   * by id (rather than replacing the array) keeps the same de-dupe guarantee as
   * the `.message.sent` listener, so a reconnect can't double-render.
   */
  private async poll(): Promise<void> {
    if (this.uuid === '') {
      return;
    }
    try {
      const response = await firstValueFrom(this.api.conversation(this.uuid));
      this.conversation.set(response.data);
      const incoming = response.data.messages ?? [];
      this.messages.update((existing) => {
        const seen = new Set(existing.map((message) => message.id));
        const additions = incoming.filter((message) => !seen.has(message.id));
        return additions.length > 0 ? [...existing, ...additions] : existing;
      });
      this.loadError.set(null);
    } catch {
      // Transient poll failures are expected while the network is flaky; the
      // next tick (or the socket coming back) will reconcile.
    }
  }

  private async switchTo(uuid: string): Promise<void> {
    this.stopTyping();
    // Opening a conversation acknowledges any idle prompts.
    this.notifications.clear();
    this.notifications.dismiss();
    this.leaveChannels();

    this.uuid = uuid;
    this.conversation.set(null);
    this.messages.set([]);
    this.tabIndex.set(0);
    this.cannedResponses.set([]);
    this.history.set(null);
    this.noteMode.set(false);
    this.setVisitorTyping(false);
    this.draft = '';

    if (this.embedded() && this.isAgent()) {
      // A 409 just means someone else already owns it (or it is closed) — the
      // thread still renders, read-only.
      await firstValueFrom(this.api.claim(uuid)).catch(() => undefined);
    }

    await this.refresh();

    // Prior conversations for the same contact (best-effort).
    void firstValueFrom(this.api.history(uuid))
      .then((response) => this.history.set(response.data))
      .catch(() => this.history.set(null));

    this.echoService.echo
      .channel(`conversation.${this.uuid}`)
      .listen('.message.sent', (payload: { message: Message }) => {
        // The visitor sending a message ends their "typing" state.
        if (payload.message.sender_type === 'visitor') {
          this.setVisitorTyping(false);
        }
        if (this.messages().every((message) => message.id !== payload.message.id)) {
          this.messages.update((messages) => [...messages, payload.message]);
        }
      })
      .listen(
        '.message.translated',
        (payload: { message_id: number; translations: Record<string, string> }) => {
          this.patchTranslations(payload.message_id, payload.translations);
        },
      )
      .listen('.visitor.typing', (payload: { typing: boolean }) => {
        this.setVisitorTyping(payload.typing !== false);
      })
      .listen('.conversation.updated', (payload: { conversation: Conversation }) => {
        this.conversation.update((current) => {
          if (current === null) {
            return current;
          }
          // This event rides the public channel, so its inbox omits agent-only
          // fields (e.g. cms_url). A shallow merge would let that stripped inbox
          // replace ours and wipe the "Open CMS" link on close — so merge the
          // inbox nested, keeping our loaded fields under the fresh public ones.
          const next = { ...current, ...payload.conversation };
          if (current.inbox || payload.conversation.inbox) {
            next.inbox = {
              ...current.inbox,
              ...payload.conversation.inbox,
            } as Conversation['inbox'];
          }
          return next;
        });
      });

    // Internal notes ride a private per-conversation channel so they reach
    // agents in real time without ever touching the visitor's public channel.
    this.echoService.echo
      .private(`conversation-notes.${this.uuid}`)
      .listen('.message.sent', (payload: { message: Message }) => {
        if (this.messages().every((message) => message.id !== payload.message.id)) {
          this.messages.update((messages) => [...messages, payload.message]);
        }
      });
  }

  private leaveChannels(): void {
    if (this.uuid !== '') {
      this.echoService.echo.leave(`conversation.${this.uuid}`);
      this.echoService.echo.leave(`conversation-notes.${this.uuid}`);
    }
  }

  protected senderLabel(message: Message): string {
    switch (message.sender_type) {
      case 'agent':
        return message.agent?.display_name ?? 'Agent';
      case 'bot':
        return 'Bot';
      case 'system':
        return 'System';
      default:
        return this.conversation()?.visitor.name ?? 'Visitor';
    }
  }

  protected senderInitial(message: Message): string {
    return this.senderLabel(message).charAt(0).toUpperCase();
  }

  protected statusLabel(status: Conversation['status']): string {
    return status.replace(/_/g, ' ');
  }

  protected activityIcon(event: ConversationEvent): string {
    return {
      accepted: 'login',
      transferred: 'swap_horiz',
      rerouted: 'alt_route',
      abandoned: 'person_off',
      closed: 'check_circle',
    }[event.type];
  }

  /** A readable, agent-facing label for an audit-trail entry. */
  protected activityLabel(event: ConversationEvent): string {
    const d = event.detail ?? {};
    switch (event.type) {
      case 'accepted':
        return `Accepted by ${event.actor_name ?? 'an agent'}`;
      case 'transferred':
        return d.from
          ? `Transferred from ${d.from} to ${event.actor_name ?? 'an agent'}`
          : `Taken over by ${event.actor_name ?? 'an agent'}`;
      case 'rerouted': {
        const target = d.to_agent ?? d.to_team;
        return `Rerouted${target ? ` to ${target}` : ''}${event.actor_name ? ` by ${event.actor_name}` : ''}`;
      }
      case 'abandoned': {
        const who = d.was_with ? ` — was with ${d.was_with}` : '';
        if (d.reason === 'visitor_left') return `Visitor left${who}`;
        if (d.reason === 'no_agent') return 'Ended with no agent';
        if (d.reason === 'inbox_failed') return `Routing failed${who}`;
        return `Abandoned (inactivity)${who}`;
      }
      case 'closed':
        if (d.by === 'visitor') return 'Closed by visitor';
        if (d.by === 'micc') return 'Closed in Ignite';
        return `Closed by ${event.actor_name ?? 'an agent'}`;
      default:
        return event.type;
    }
  }

  protected async accept(): Promise<void> {
    await this.action(() => firstValueFrom(this.api.accept(this.uuid)), 'Conversation accepted');
  }

  /** Admin-only: move the conversation to the recycle bin (restorable for 30 days). */
  protected async deleteConversation(): Promise<void> {
    if (
      !(await this.confirm.ask({
        message: 'Move this conversation to the recycle bin? It can be restored for 30 days.',
        danger: true,
      }))
    ) {
      return;
    }
    this.deleting.set(true);
    try {
      await firstValueFrom(this.adminApi.deleteConversation(this.uuid));
      this.snackBar.open('Conversation moved to the recycle bin.', 'Dismiss', { duration: 3000 });
      await this.router.navigateByUrl('/agent');
    } catch {
      this.snackBar.open('Could not delete the conversation.', 'Dismiss', { duration: 4000 });
    } finally {
      this.deleting.set(false);
    }
  }

  /** Navigate the embed tab to the CMS (the chat has ended). */
  protected openCms(url: string): void {
    window.location.assign(url);
  }

  protected async close(): Promise<void> {
    await this.action(() => firstValueFrom(this.api.close(this.uuid)), 'Conversation closed');

    const cmsUrl = this.conversation()?.inbox?.cms_url;
    if (!this.isOpen() && cmsUrl) {
      window.open(cmsUrl, '_blank', 'noopener');
    }
  }

  protected reroute(): void {
    this.dialog
      .open<RerouteDialog, void, RerouteTarget | undefined>(RerouteDialog)
      .afterClosed()
      .subscribe((target) => {
        if (target !== undefined) {
          void this.action(
            () => firstValueFrom(this.api.reroute(this.uuid, target)),
            'Conversation rerouted',
          );
        }
      });
  }

  protected async send(): Promise<void> {
    const body = this.draft.trim();
    if (body === '') {
      return;
    }

    if (this.noteMode()) {
      await this.submitNote(body);
      return;
    }

    this.draft = '';
    this.stopTyping();
    // Replying resolves the idle prompt.
    this.notifications.dismiss();

    try {
      const response = await firstValueFrom(this.api.send(this.uuid, body));
      if (this.messages().every((message) => message.id !== response.data.id)) {
        this.messages.update((messages) => [...messages, response.data]);
      }
    } catch {
      this.draft = body;
      this.snackBar.open('Message failed to send.', 'Dismiss', { duration: 4000 });
    }
  }

  /** Save an agent-only internal note (never shown to the visitor). */
  private async submitNote(body: string): Promise<void> {
    this.draft = '';
    try {
      const response = await firstValueFrom(this.api.note(this.uuid, body));
      if (this.messages().every((message) => message.id !== response.data.id)) {
        this.messages.update((messages) => [...messages, response.data]);
      }
    } catch {
      this.draft = body;
      this.snackBar.open('Note failed to save.', 'Dismiss', { duration: 4000 });
    }
  }

  protected async loadCanned(): Promise<void> {
    const language = this.conversation()?.language ?? '';
    const response = await firstValueFrom(this.api.cannedResponses(language));
    this.cannedResponses.set(response.data);
  }

  protected useCanned(canned: CannedResponse): void {
    this.draft = this.draft === '' ? canned.body : `${this.draft}\n${canned.body}`;
  }

  /** Send the suggested idle follow-up straight to the visitor, then dismiss. */
  protected async sendFollowUp(text: string): Promise<void> {
    if (!this.canSend()) {
      return;
    }
    this.notifications.dismiss();

    try {
      const response = await firstValueFrom(this.api.send(this.uuid, text));
      if (this.messages().every((message) => message.id !== response.data.id)) {
        this.messages.update((messages) => [...messages, response.data]);
      }
    } catch {
      this.snackBar.open('Follow-up failed to send.', 'Dismiss', { duration: 4000 });
    }
  }

  protected async onFilePicked(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = input.files;
    input.value = ''; // let the same file be re-picked later
    await this.uploadFiles(files);
  }

  /** Drag a file anywhere over the chat, or paste an image, to upload it. */
  protected onDragOver(event: DragEvent): void {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes('Files')) {
      return;
    }
    event.preventDefault();
    if (this.canSend()) {
      event.dataTransfer.dropEffect = 'copy';
      this.dragActive.set(true);
    }
  }

  protected onDragLeave(event: DragEvent): void {
    // Only clear when the pointer leaves the chat, not when crossing child nodes.
    const related = event.relatedTarget as Node | null;
    const current = event.currentTarget as HTMLElement;
    if (!related || !current.contains(related)) {
      this.dragActive.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types).includes('Files')) {
      return;
    }
    event.preventDefault();
    this.dragActive.set(false);
    void this.uploadFiles(event.dataTransfer.files);
  }

  protected onPaste(event: ClipboardEvent): void {
    if (!this.canSend() || !event.clipboardData) {
      return;
    }
    const files = Array.from(event.clipboardData.items)
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length > 0) {
      event.preventDefault();
      void this.uploadFiles(files);
    }
  }

  private async uploadFiles(files: FileList | File[] | null | undefined): Promise<void> {
    const list = files ? Array.from(files) : [];
    if (list.length === 0 || !this.canSend()) {
      return;
    }

    this.uploading.set(true);
    this.notifications.dismiss();
    try {
      for (let i = 0; i < list.length; i++) {
        this.uploadProgress.set({ done: i + 1, total: list.length });
        await this.uploadOne(list[i]);
      }
    } finally {
      this.uploading.set(false);
      this.uploadProgress.set(null);
    }
  }

  /** Append a message from an HTTP response unless the realtime broadcast already delivered it. */
  protected appendSentMessage(message: Message): void {
    if (this.messages().every((existing) => existing.id !== message.id)) {
      this.messages.update((messages) => [...messages, message]);
    }
  }

  private async uploadOne(file: File): Promise<void> {
    try {
      const response = await firstValueFrom(this.api.uploadAttachment(this.uuid, file));
      this.appendSentMessage(response.data);
    } catch (error) {
      const body = (error as { error?: { message?: string; errors?: Record<string, string[]> } })
        .error;
      const text = body?.errors?.['file']?.[0] ?? body?.message ?? 'Upload failed.';
      this.snackBar.open(text, 'Dismiss', { duration: 4000 });
    }
  }

  protected formatSize(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${Math.round(bytes / 1024)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  protected onEnter(event: Event): void {
    if (!(event as KeyboardEvent).shiftKey) {
      event.preventDefault();
      void this.send();
    }
  }

  protected onTyping(): void {
    // A note is not a visitor-facing reply, so never leak a typing indicator.
    if (!this.canSend() || this.noteMode()) {
      return;
    }

    if (!this.typingActive) {
      this.typingActive = true;
      void firstValueFrom(this.api.typing(this.uuid, true)).catch(() => undefined);
    }

    if (this.typingTimer !== null) {
      clearTimeout(this.typingTimer);
    }
    this.typingTimer = setTimeout(() => this.stopTyping(), 3000);
  }

  protected insertAnswer(answer: string): void {
    this.draft = this.draft === '' ? answer : `${this.draft}\n${answer}`;
  }

  protected translationsOf(message: Message): { lang: string; text: string }[] {
    const translations = (message.meta?.['translations'] ?? {}) as Record<string, string>;

    return Object.entries(translations).map(([lang, text]) => ({ lang, text }));
  }

  /** Both directions are offered for either side of the conversation; auto mode
   *  fills one of them in already, the agent can still ask for the other. */
  protected readonly languages = [
    { code: 'en', label: 'English' },
    { code: 'ms', label: 'Bahasa Melayu' },
  ];

  protected canTranslate(message: Message): boolean {
    return (
      this.appConfig.translation().enabled &&
      (message.sender_type === 'visitor' || message.sender_type === 'agent')
    );
  }

  protected async translateMessage(message: Message, target: string): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.api.translateMessage(this.uuid, message.id, target),
      );
      this.patchTranslations(
        message.id,
        (response.data.meta?.['translations'] ?? {}) as Record<string, string>,
      );
    } catch (error) {
      const text =
        (error as { error?: { message?: string } }).error?.message ?? 'Translation failed.';
      this.snackBar.open(text, 'Dismiss', { duration: 4000 });
    }
  }

  protected async translateDraft(target: string): Promise<void> {
    const original = this.draft.trim();
    if (original === '') {
      return;
    }

    try {
      const response = await firstValueFrom(this.api.translateDraft(original, target));
      this.draft = response.data.translation;

      // The model sometimes mangles a sentence, so keep a way back to what the
      // agent actually typed rather than making them retype it.
      this.snackBar
        .open(`Draft translated to ${target.toUpperCase()}`, 'Undo', { duration: 6000 })
        .onAction()
        .subscribe(() => (this.draft = original));
    } catch (error) {
      const message =
        (error as { error?: { message?: string } }).error?.message ?? 'Translation failed.';
      this.snackBar.open(message, 'Dismiss', { duration: 4000 });
    }
  }

  private patchTranslations(messageId: number, translations: Record<string, string>): void {
    this.messages.update((messages) =>
      messages.map((message) =>
        message.id === messageId
          ? { ...message, meta: { ...(message.meta ?? {}), translations } }
          : message,
      ),
    );
  }

  private stopTyping(): void {
    if (this.typingActive) {
      this.typingActive = false;
      void firstValueFrom(this.api.typing(this.uuid, false)).catch(() => undefined);
    }
    if (this.typingTimer !== null) {
      clearTimeout(this.typingTimer);
      this.typingTimer = null;
    }
  }

  /**
   * Show/hide the visitor typing indicator, with a safety auto-clear in case
   * the "stopped typing" broadcast is missed.
   */
  private setVisitorTyping(on: boolean): void {
    if (this.visitorTypingTimer !== null) {
      clearTimeout(this.visitorTypingTimer);
      this.visitorTypingTimer = null;
    }
    this.visitorTyping.set(on);
    if (on) {
      this.visitorTypingTimer = setTimeout(() => this.visitorTyping.set(false), 5000);
    }
  }

  private async refresh(): Promise<void> {
    try {
      const response = await firstValueFrom(this.api.conversation(this.uuid));
      this.conversation.set(response.data);
      this.messages.set(response.data.messages ?? []);
      this.loadError.set(null);
    } catch (error) {
      const status = (error as { status?: number }).status;
      const reason = (error as { error?: { message?: string } }).error?.message;

      // 403 has several causes (another agent owns it, the account has no agent
      // profile, the agent's team does not work this inbox), so prefer the
      // server's reason; the generic line only when it gave none.
      this.loadError.set(
        status === 403
          ? (reason ?? 'This conversation is being handled by another agent.')
          : status === 404
            ? 'This conversation no longer exists.'
            : 'This conversation could not be loaded.',
      );
    }
  }

  private async action(run: () => Promise<unknown>, successMessage: string): Promise<void> {
    this.busy.set(true);
    try {
      await run();
      await this.refresh();
      this.snackBar.open(successMessage, undefined, { duration: 2500 });
    } catch (error) {
      const message =
        (error as { error?: { message?: string } }).error?.message ?? 'Action failed.';
      this.snackBar.open(message, 'Dismiss', { duration: 4000 });
    } finally {
      this.busy.set(false);
    }
  }

  private scrollToBottom(): void {
    const element = this.thread()?.nativeElement;
    if (element !== undefined) {
      element.scrollTop = element.scrollHeight;
    }
  }
}
