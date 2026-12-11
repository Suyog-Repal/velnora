import { formatMinor } from './currency.ts';

export function amountDisplay(paise: number, sign: 'signed' | 'plain' = 'signed') {
  return {
    text: (paise < 0 ? '−' : paise > 0 && sign === 'signed' ? '+' : '') + formatMinor(Math.abs(paise)),
    tone: paise > 0 && sign === 'signed' ? 'success' : 'neutral',
  };
}

function daysUntil(due: string | null, now: Date): number | null {
  if (!due) return null;
  const date = Date.parse(due + 'T00:00:00Z');
  return Number.isFinite(date) ? (date - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000 : null;
}

export type ReminderTone = 'upcoming' | 'today' | 'overdue';

export function reminderTone(due: string | null, now = new Date()): ReminderTone {
  const days = daysUntil(due, now);
  return days === 0 ? 'today' : days !== null && days < 0 ? 'overdue' : 'upcoming';
}

export function dueDisplay(due: string | null, now = new Date()) {
  const days = daysUntil(due, now);
  if (days === null) return { label: 'No due date', tone: 'neutral' } as const;
  if (days < 0) return { label: `Overdue ${-days} day${days === -1 ? '' : 's'}`, tone: 'danger' } as const;
  if (days === 0) return { label: 'Due today', tone: 'warning' } as const;
  if (days === 1) return { label: 'Due tomorrow', tone: 'neutral' } as const;
  return { label: 'Due ' + new Date(due + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), tone: 'neutral' } as const;
}
