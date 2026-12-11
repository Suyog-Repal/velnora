import { localYmd, parseYmd } from '../services/dateUtils.ts';

export function recordDateLabel(value: string, now = new Date()): string {
  const day = parseYmd(value);
  if (!day) return 'Select date';
  const date = new Date(day.year, day.month0, day.day, 12);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const short = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  if (value === localYmd(now)) return 'Today, ' + short;
  if (value === localYmd(yesterday)) return 'Yesterday, ' + short;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
