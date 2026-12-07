import { KbArticleStatus } from '../../core/api-types';

export const KB_STATUSES: { value: KbArticleStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'in_review', label: 'In review' },
  { value: 'needs_update', label: 'Needs update' },
  { value: 'approved', label: 'Approved' },
];

/**
 * Statuses a language version may be saved with, given its saved status
 * (null for a new version). Mirrors KbArticleStatus::allowedFrom() on the server.
 */
export function kbAllowedStatuses(current: KbArticleStatus | null): { value: KbArticleStatus; label: string }[] {
  const allowed: Record<KbArticleStatus | 'new', KbArticleStatus[]> = {
    new: ['draft', 'in_review'],
    draft: ['draft', 'in_review'],
    in_review: ['in_review', 'needs_update', 'approved'],
    needs_update: ['needs_update', 'in_review', 'approved'],
    approved: ['approved', 'needs_update'],
  };

  return KB_STATUSES.filter((entry) => allowed[current ?? 'new'].includes(entry.value));
}

export function kbStatusLabel(status: KbArticleStatus): string {
  return KB_STATUSES.find((entry) => entry.value === status)?.label ?? status;
}
