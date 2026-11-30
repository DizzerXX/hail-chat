import { KbArticleStatus } from '../../core/api-types';

export const KB_STATUSES: { value: KbArticleStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'in_review', label: 'In review' },
  { value: 'needs_update', label: 'Needs update' },
  { value: 'approved', label: 'Approved' },
];

export function kbStatusLabel(status: KbArticleStatus): string {
  return KB_STATUSES.find((entry) => entry.value === status)?.label ?? status;
}
