import { balanceFreshness, type BalanceView } from '../services/accountBalanceService.ts';
import { localYmd, parseYmd, shiftMonth } from '../services/dateUtils.ts';
import { addDays, monthlyDate } from '../investments/schedule.ts';

export interface PaymentInput {
  name: string;
  amount: number; // integer paise
  due: string;
  account_id: string | null;
  category: string | null;
  monthly: boolean;
  remind: boolean;
}
export interface Rule extends PaymentInput {
  id: string;
  first_index: number;
  anchor: number;
  revision: number;
}
export interface Occurrence extends PaymentInput {
  id: string;
  schedule_id: string;
  ordinal: number;
  paid_at: string | null;
  transaction_id: string | null;
  sip: boolean;
  revision: number;
  historical: boolean;
}
export type Snapshot = Omit<Occurrence, 'id' | 'sip' | 'revision' | 'historical'>;

export function validAmount(amount: number) {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 100_000_000_000_000;
}

export function validatePayment(input: PaymentInput): string | null {
  if (!input.name.trim()) return 'Enter a payment name.';
  if (!validAmount(input.amount)) return 'Enter a valid positive amount.';
  if (!parseYmd(input.due) || input.due.trim() !== input.due) return 'Choose a valid due date.';
  return null;
}

export const chronological = (a: Occurrence, b: Occurrence) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id);

// The ordinal is independent of the calendar date. Changing the 18th to the 19th
// keeps the same occurrence identity. A February clamp never becomes a new anchor.
export function materialize(rule: Rule, saved: Snapshot[], through: string, includeNext = false): Occurrence[] {
  const rows: Occurrence[] = [];
  const first = parseYmd(rule.due)!;
  const recorded = new Set(saved.map(s => s.ordinal));
  const lastPaid = saved.reduce((n, s) => s.paid_at ? Math.max(n, s.ordinal) : n, -1);
  const append = (s: Snapshot) => rows.push({
    ...s, monthly: !!s.monthly, remind: !!s.remind, revision: rule.revision,
    historical: s.ordinal < Math.max(rule.first_index, lastPaid),
    id: rule.id + ':' + s.ordinal, sip: false,
  });
  for (const row of saved) append(row);
  for (let ordinal = rule.first_index; ; ordinal++) {
    const offset = ordinal - rule.first_index;
    const { year, month0 } = shiftMonth(first.year, first.month0, offset);
    if (year > 9999) break;
    const due = offset ? monthlyDate(year, month0, rule.anchor) : rule.due;
    if (due > through && !includeNext) break;
    if (!recorded.has(ordinal)) {
      append({ ...rule, schedule_id: rule.id, ordinal, due, transaction_id: null, paid_at: null });
      if (due > through) break;
    }
    if (!rule.monthly) break;
  }
  return rows.sort(chronological);
}

export function homePayment(items: Occurrence[], today: string) {
  const open = items.filter(p => !p.paid_at).sort(chronological);
  return open.find(p => p.due >= today) ?? open[0] ?? null;
}

export function reminderDays(rows: Occurrence[], today: string) {
  return [...new Set(rows.filter(p => !p.paid_at && !p.sip && p.remind && p.due >= today)
    .map(p => addDays(p.due, -1)).filter(day => day >= today))].sort();
}

export type PlannedIncome = { account_id: string; amount: number; due: string; name: string };
export type Move = { id: string; name: string; due: string; delta: number; sip: boolean };
export type Point = Move & { balance: number };
export type Forecast = {
  state: 'ready'; start: Point; low: Point; shortfall?: Point; points: Point[]; includesIncome: boolean;
} | { state: 'stale' | 'unknown' };

// There is no planned-income feed in the ledger. The optional input is deliberately
// separate from receivables, existing deposits and other accounts.
export function forecast(account: string, balance: BalanceView | null, payments: Occurrence[], now: Date,
  income: PlannedIncome[] = [], preview?: { id: string; due: string }): Forecast {
  const today = localYmd(now);
  const end = addDays(today, 29);
  const freshness = balanceFreshness(balance, now, 30 * 24);
  if (!balance || freshness.state === 'unknown' || Date.parse(balance.captured_at) > now.getTime() + 300000) return { state: 'unknown' };
  if (freshness.state === 'stale') return { state: 'stale' };
  const inRange = (day: string) => day >= today && day <= end && !!parseYmd(day);
  const moves: Move[] = [];
  for (const p of payments) {
    if (p.paid_at || p.account_id !== account || !inRange(p.due)) continue;
    const due = p.sip && p.id === preview?.id && inRange(preview.due) ? preview.due : p.due;
    moves.push({ id: p.id, name: p.name, due, delta: -p.amount, sip: p.sip });
  }
  for (const [index, item] of income.entries()) {
    if (item.account_id === account && inRange(item.due) && Number.isSafeInteger(item.amount) && item.amount > 0)
      moves.push({ id: 'income:' + index, name: item.name, due: item.due, delta: item.amount, sip: false });
  }
  // With dates but no times, don't rely on a same-day credit arriving before a debit.
  moves.sort((a, b) => a.due.localeCompare(b.due) || Number(a.delta > 0) - Number(b.delta > 0) || a.id.localeCompare(b.id));
  const start: Point = { id: 'start', name: 'Starting balance', due: localYmd(new Date(balance.captured_at)), balance: balance.amount_paise, delta: 0, sip: false };
  let running = start.balance;
  const points = moves.map(move => ({ ...move, balance: running += move.delta }));
  const low = points.reduce((min, point) => point.balance < min.balance ? point : min, start);
  return { state: 'ready', start, points, low, shortfall: [start, ...points].find(p => p.balance < 0), includesIncome: moves.some(p => p.delta > 0) };
}
