import { FaqStatus } from '../../core/api-types';

export const FAQ_STATUSES: { value: FaqStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'in_review', label: 'In review' },
  { value: 'needs_update', label: 'Needs update' },
  { value: 'approved', label: 'Approved' },
];

export function faqStatusLabel(status: FaqStatus): string {
  return FAQ_STATUSES.find((entry) => entry.value === status)?.label ?? status;
}
