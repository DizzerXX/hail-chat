import { Component, computed, input } from '@angular/core';
import { KbAudience } from '../../core/api-types';

interface Segment {
  text: string;
  link: boolean;
}

/** Same URL rule as appendLinkified in backend/public/widget.js. */
const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

function linkify(text: string): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_PATTERN)) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), link: false });
    }
    segments.push({ text: match[0], link: true });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), link: false });
  }

  return segments;
}

/** Widget-style accordion item showing how a Knowledge Base answer will read to visitors. */
@Component({
  selector: 'app-kb-preview',
  template: `
    @if (audience() === 'agents') {
      <p class="agents-only" data-testid="agents-only-note">
        Agents only — not shown in the customer widget
      </p>
    }
    <div class="item" [class.open]="open">
      <button type="button" class="q" (click)="open = !open" [attr.aria-expanded]="open">
        <span>{{ question() || 'Question' }}</span>
        <span class="chevron" aria-hidden="true">{{ open ? '−' : '+' }}</span>
      </button>
      @if (open) {
        <div class="a">
          @for (segment of segments(); track $index) {
            @if (segment.link) {
              <a [href]="segment.text" target="_blank" rel="noopener noreferrer">{{ segment.text }}</a>
            } @else {
              {{ segment.text }}
            }
          }
        </div>
      }
    </div>
  `,
  styles: `
    .agents-only {
      margin: 0 0 6px;
      font-size: 12px;
      opacity: 0.8;
    }
    .item {
      border: 1px solid rgba(128, 128, 128, 0.35);
      border-radius: 10px;
      overflow: hidden;
    }
    .q {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      padding: 10px 14px;
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      font-weight: 600;
      text-align: left;
      cursor: pointer;
    }
    .a {
      padding: 0 14px 12px;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
  `,
})
export class KbPreview {
  readonly question = input('');
  readonly answer = input('');
  readonly audience = input<KbAudience>('customer');

  protected open = true;
  protected readonly segments = computed(() => linkify(this.answer()));
}
