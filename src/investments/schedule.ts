/**
 * Pure schedule arithmetic for investment plans. Calendar dates are 'YYYY-MM-DD' strings in device local time and are
 * computed with UTC day arithmetic, so a timezone or daylight-saving change can never shift which DAY an occurrence is
 * on. Only checkInstant() turns a date plus the reminder time into an instant, using the device's local clock.
 *
 * Rules:
 * - daily: every day; weekly: the chosen weekday; monthly: the chosen day, or the month's last day when the month is
 *   shorter (31 -> 30 Apr, 28/29 Feb).
 * - nothing before start_date or after end_date (both inclusive);
 * - nothing on a paused day (paused_from inclusive, resumed_on exclusive; an open pause lasts forever).
 */
import { daysInMonth, formatDisplayDate, formatDisplayTime, parseYmd, toYmd, type Ymd } from '../services/dateUtils.ts';
import type { PausePeriod, ScheduleSpec } from './types.ts';

const DAY_MS = 86_400_000;
const utcOf = (ymd: Ymd): number => { const p = parseYmd(ymd); if (!p) throw new Error(`Invalid date: ${ymd}`); return Date.UTC(p.year, p.month0, p.day); };
const fromUtc = (ms: number): Ymd => { const d = new Date(ms); return toYmd(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

export const addDays = (ymd: Ymd, days: number): Ymd => fromUtc(utcOf(ymd) + days * DAY_MS);
/** 0 = Sunday ... 6 = Saturday. */
export const dayOfWeek = (ymd: Ymd): number => new Date(utcOf(ymd)).getUTCDay();
export const daysBetween = (from: Ymd, to: Ymd): number => Math.round((utcOf(to) - utcOf(from)) / DAY_MS);
export const maxYmd = (a: Ymd, b: Ymd): Ymd => (a >= b ? a : b);
export const minYmd = (a: Ymd, b: Ymd): Ymd => (a <= b ? a : b);

/** The monthly occurrence date in a given month: the chosen day, or the month's last day when the month is shorter. */
export function monthlyDate(year: number, month0: number, dayOfMonth: number): Ymd {
  return toYmd(year, month0, Math.min(dayOfMonth, daysInMonth(year, month0)));
}

export function isPaused(ymd: Ymd, pauses: readonly PausePeriod[]): boolean {
  return pauses.some((p) => ymd >= p.paused_from && (p.resumed_on === null || ymd < p.resumed_on));
}

function matchesFrequency(spec: ScheduleSpec, ymd: Ymd): boolean {
  if (spec.frequency === 'daily') return true;
  if (spec.frequency === 'weekly') return spec.weekday !== null && dayOfWeek(ymd) === spec.weekday;
  if (spec.day_of_month === null) return false;
  const p = parseYmd(ymd)!;
  return ymd === monthlyDate(p.year, p.month0, spec.day_of_month);
}

/** Whether the plan has an occurrence on this calendar date. */
export function occursOn(spec: ScheduleSpec, ymd: Ymd, pauses: readonly PausePeriod[] = []): boolean {
  if (!parseYmd(ymd) || ymd < spec.start_date || (spec.end_date && ymd > spec.end_date)) return false;
  return matchesFrequency(spec, ymd) && !isPaused(ymd, pauses);
}

/** Candidate dates by frequency in [from, to], before start/end/pause filtering. Generated directly, never by scanning every day for monthly. */
function* candidates(spec: ScheduleSpec, from: Ymd, to: Ymd): Generator<Ymd> {
  if (spec.frequency === 'daily') {
    for (let d = from; d <= to; d = addDays(d, 1)) yield d;
  } else if (spec.frequency === 'weekly') {
    if (spec.weekday === null) return;
    let d = addDays(from, (spec.weekday - dayOfWeek(from) + 7) % 7);
    for (; d <= to; d = addDays(d, 7)) yield d;
  } else {
    if (spec.day_of_month === null) return;
    const f = parseYmd(from)!; const t = parseYmd(to)!;
    for (let y = f.year, m = f.month0; y < t.year || (y === t.year && m <= t.month0); m === 11 ? (y += 1, m = 0) : (m += 1)) {
      const d = monthlyDate(y, m, spec.day_of_month);
      if (d >= from && d <= to) yield d;
    }
  }
}

/** Every occurrence in [from, to] inclusive, in order. `limit` caps the result for very long daily ranges. */
export function occurrencesBetween(spec: ScheduleSpec, from: Ymd, to: Ymd, pauses: readonly PausePeriod[] = [], limit = 5000): Ymd[] {
  const lo = maxYmd(from, spec.start_date);
  const hi = spec.end_date ? minYmd(to, spec.end_date) : to;
  const out: Ymd[] = [];
  if (lo > hi) return out;
  for (const d of candidates(spec, lo, hi)) {
    if (isPaused(d, pauses)) continue;
    out.push(d);
    if (out.length >= limit) break;
  }
  return out;
}

const SEARCH_YEARS = 100;

/** The first occurrence on or after `from`, or null when there is none (ended, or paused with no resume). */
export function nextOccurrence(spec: ScheduleSpec, from: Ymd, pauses: readonly PausePeriod[] = []): Ymd | null {
  let lo = maxYmd(from, spec.start_date);
  const horizon = addDays(lo, 366 * SEARCH_YEARS);
  const hi = spec.end_date ? minYmd(horizon, spec.end_date) : horizon;
  while (lo <= hi) {
    // An open pause covering lo means nothing can ever come after it.
    const open = pauses.find((p) => p.resumed_on === null && p.paused_from <= lo);
    if (open) return null;
    // Skip straight past a closed pause that covers lo.
    const closed = pauses.find((p) => p.resumed_on !== null && lo >= p.paused_from && lo < p.resumed_on);
    if (closed) { lo = closed.resumed_on!; continue; }
    const windowEnd = minYmd(hi, addDays(lo, 400));
    const found = occurrencesBetween(spec, lo, windowEnd, pauses, 1)[0];
    if (found) return found;
    lo = addDays(windowEnd, 1);
  }
  return null;
}

/** The local instant of the check on a date: the date at the reminder time, on the device's clock. */
export function checkInstant(ymd: Ymd, reminderTime: string): Date {
  const p = parseYmd(ymd);
  const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(reminderTime);
  if (!p || !t) throw new Error('Invalid date or time');
  // In a daylight-saving gap (a time that does not exist that day) JavaScript moves forward to the next valid time.
  return new Date(p.year, p.month0, p.day, Number(t[1]), Number(t[2]), 0, 0);
}

/** The next check at or after `now`: today's if its time has not passed yet, otherwise the next occurrence. */
export function nextCheck(spec: ScheduleSpec, now: Date, pauses: readonly PausePeriod[] = []): { date: Ymd; at: Date } | null {
  const today = toYmd(now.getFullYear(), now.getMonth(), now.getDate());
  let date = nextOccurrence(spec, today, pauses);
  if (date === today && checkInstant(today, spec.reminder_time).getTime() < now.getTime()) date = nextOccurrence(spec, addDays(today, 1), pauses);
  return date ? { date, at: checkInstant(date, spec.reminder_time) } : null;
}

/** Whether a plan with an end date has no occurrences left from `today` on. */
export function hasEnded(spec: ScheduleSpec, today: Ymd): boolean {
  return !!spec.end_date && (spec.end_date < today || nextOccurrence({ ...spec }, today) === null);
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${s}`;
}

/** "Daily at 8:00 AM", "Every Monday at ...", "Monthly on the 31st (last day in shorter months) at ...". */
export function describeSchedule(spec: Pick<ScheduleSpec, 'frequency' | 'weekday' | 'day_of_month' | 'reminder_time'>): string {
  const at = formatDisplayTime(spec.reminder_time) || spec.reminder_time;
  if (spec.frequency === 'daily') return `Daily at ${at}`;
  if (spec.frequency === 'weekly') return `Every ${WEEKDAY_NAMES[spec.weekday ?? 0]} at ${at}`;
  const day = spec.day_of_month ?? 1;
  return `Monthly on the ${ordinal(day)}${day > 28 ? ' (last day in shorter months)' : ''} at ${at}`;
}

/** "Today", "Tomorrow", or "Fri, 05 Dec 2026". */
export function relativeDayLabel(ymd: Ymd, today: Ymd): string {
  const diff = daysBetween(today, ymd);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return `${WEEKDAY_NAMES[dayOfWeek(ymd)].slice(0, 3)}, ${formatDisplayDate(ymd)}`;
}
