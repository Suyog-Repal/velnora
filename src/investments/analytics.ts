/**
 * Investment analytics, worked out only from what the person recorded (spec section 11). Pure functions: the screens,
 * exports and tests all read the same numbers. Nothing here estimates a valuation, NAV or return; there is no valuation
 * data in Velnora, so every view says current value is unavailable instead of inventing one.
 *
 * Counting: completed and confirmed entries are money that moved. Pending is shown apart, failed and cancelled count
 * nowhere (see summarizeTxns). A past plan date with no contribution is "not recorded", never "missed".
 */
import { MONTH_NAMES, MONTH_SHORT, daysInMonth, parseYmd, toYmd, type Ymd } from '../services/dateUtils.ts';
import type { IDatabase } from '../db/types.ts';
import type { Scope } from '../services/categoryService.ts';
import { addDays } from './schedule.ts';
import { getPauses, listPlans } from './planService.ts';
import { listInvestmentTxns, planDateStatuses, summarizeTxns, type DateStatus, type InvestTotals, type InvestmentTransaction } from './txnService.ts';
import { platformLabel, typeLabel, type InvestmentPlan, type PausePeriod } from './types.ts';

export interface InvestData {
  /** Every plan that is not deleted, archived ones included (their history still counts). */
  plans: InvestmentPlan[];
  pauses: Map<string, PausePeriod[]>;
  /** Every live entry, newest first. */
  txns: InvestmentTransaction[];
}

export interface Period { from: Ymd; to: Ymd }

const SETTLED = new Set(['completed', 'confirmed']);
const settled = (t: Pick<InvestmentTransaction, 'status'>) => SETTLED.has(t.status);
const inPeriod = (d: Ymd, p: Period) => d >= p.from && d <= p.to;

// ───────────────────────── date ranges ─────────────────────────

export type RangePreset = '1m' | '3m' | '6m' | '1y' | 'all' | 'custom';
export const RANGE_LABELS: Record<RangePreset, string> = { '1m': '1M', '3m': '3M', '6m': '6M', '1y': '1Y', all: 'All', custom: 'Custom' };

/** The same day n months earlier (clamped to the month's last day). */
export function shiftMonths(ymd: Ymd, n: number): Ymd {
  const d = parseYmd(ymd)!;
  const total = d.year * 12 + d.month0 + n;
  const year = Math.floor(total / 12); const month0 = total - year * 12;
  return toYmd(year, month0, Math.min(d.day, daysInMonth(year, month0)));
}

/**
 * A rolling range ending today ("1M" = the last month, today included). "All" starts at the earliest record or plan
 * start; custom uses the dates given.
 */
export function rangeFor(preset: RangePreset, today: Ymd, data: Pick<InvestData, 'plans' | 'txns'>, custom?: Period | null): Period {
  if (preset === 'custom' && custom) return custom.from <= custom.to ? custom : { from: custom.to, to: custom.from };
  const months = { '1m': 1, '3m': 3, '6m': 6, '1y': 12 } as Record<string, number>;
  if (months[preset]) return { from: addDays(shiftMonths(today, -months[preset]), 1), to: today };
  const starts = [...data.txns.map((t) => t.occurred_date), ...data.plans.map((p) => p.start_date)].filter((d) => d <= today).sort();
  return { from: starts[0] ?? today, to: today };
}

export const monthKey = (ymd: Ymd) => ymd.slice(0, 7);
export function monthPeriod(month: string): Period {
  const [y, m] = month.split('-').map(Number);
  return { from: toYmd(y, m - 1, 1), to: toYmd(y, m - 1, daysInMonth(y, m - 1)) };
}
export function shiftMonth(month: string, n: number): string { return monthKey(shiftMonths(`${month}-01`, n)); }
export function monthTitle(month: string): string { const [y, m] = month.split('-').map(Number); return `${MONTH_NAMES[m - 1]} ${y}`; }

export type YearKind = 'calendar' | 'financial';
/** Calendar year: Jan–Dec. Financial year (India): 1 April to 31 March, named by its start year. */
export function yearPeriod(year: number, kind: YearKind): Period {
  return kind === 'calendar' ? { from: toYmd(year, 0, 1), to: toYmd(year, 11, 31) } : { from: toYmd(year, 3, 1), to: toYmd(year + 1, 2, 31) };
}
export function yearTitle(year: number, kind: YearKind): string {
  return kind === 'calendar' ? `${year} (calendar year)` : `FY ${year}–${String((year + 1) % 100).padStart(2, '0')} (Apr–Mar)`;
}
/** The year (calendar or financial) a date falls in. */
export function yearOf(ymd: Ymd, kind: YearKind): number {
  const d = parseYmd(ymd)!;
  return kind === 'calendar' || d.month0 >= 3 ? d.year : d.year - 1;
}

/** Month keys from the month of `from` to the month of `to`, inclusive. */
export function monthsBetween(p: Period): string[] {
  const out: string[] = [];
  for (let m = monthKey(p.from); m <= monthKey(p.to) && out.length < 600; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

// ───────────────────────── monthly series ─────────────────────────

export interface MonthBucket { month: string; label: string; contributedPaise: number; redeemedPaise: number; contributions: number }

/** Settled contributions and redemptions per month across the period (every month present, zero when empty). */
export function monthlySeries(txns: readonly InvestmentTransaction[], p: Period): MonthBucket[] {
  const map = new Map(monthsBetween(p).map((m) => [m, { month: m, label: `${MONTH_SHORT[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`, contributedPaise: 0, redeemedPaise: 0, contributions: 0 }]));
  for (const t of txns) {
    if (!settled(t) || !inPeriod(t.occurred_date, p)) continue;
    const b = map.get(monthKey(t.occurred_date));
    if (!b) continue;
    if (t.kind === 'contribution') { b.contributedPaise += t.amount_paise; b.contributions += 1; }
    else if (t.kind === 'redemption') b.redeemedPaise += t.amount_paise;
  }
  return [...map.values()];
}

// ───────────────────────── allocation ─────────────────────────

export type AllocationBy = 'plan' | 'platform' | 'type';
export interface AllocationSlice { key: string; label: string; paise: number; /** Share in tenths of a percent (the slices add up to 1000). */ tenths: number }

/**
 * How the money contributed in the period is spread. It is amounts contributed (cost), not current value: there is
 * no valuation data. Shares are rounded so they always add up to exactly 100%.
 */
export function allocation(data: InvestData, p: Period, by: AllocationBy): AllocationSlice[] {
  const plans = new Map(data.plans.map((x) => [x.id, x]));
  const sums = new Map<string, { label: string; paise: number }>();
  for (const t of data.txns) {
    if (t.kind !== 'contribution' || !settled(t) || !inPeriod(t.occurred_date, p)) continue;
    const plan = plans.get(t.plan_id);
    if (!plan) continue;
    const [key, label] = by === 'plan' ? [plan.id, plan.name]
      : by === 'platform' ? [`${t.platform}|${t.platform_name ?? ''}`, platformLabel({ platform: t.platform as InvestmentPlan['platform'], platform_name: t.platform_name })]
      : [plan.investment_type, typeLabel(plan.investment_type)];
    const s = sums.get(key) ?? { label, paise: 0 };
    s.paise += t.amount_paise; sums.set(key, s);
  }
  const rows = [...sums.entries()].map(([key, s]) => ({ key, label: s.label, paise: s.paise })).sort((a, b) => b.paise - a.paise || (a.label < b.label ? -1 : 1));
  const total = rows.reduce((s, r) => s + r.paise, 0);
  if (!total) return [];
  // Largest remainder: floor each share, then hand the leftover tenths to the biggest remainders.
  const raw = rows.map((r) => (r.paise * 1000) / total);
  const tenths = raw.map(Math.floor);
  let left = 1000 - tenths.reduce((s, x) => s + x, 0);
  [...raw.keys()].sort((a, b) => (raw[b] - tenths[b]) - (raw[a] - tenths[a]) || a - b).forEach((i) => { if (left > 0) { tenths[i] += 1; left -= 1; } });
  return rows.map((r, i) => ({ ...r, tenths: tenths[i] }));
}

// ───────────────────────── period analysis ─────────────────────────

export interface PlanBreakdown { planId: string; name: string; platform: string; contributedPaise: number; contributions: number; redeemedPaise: number; notRecorded: number }

export interface PeriodAnalysis {
  period: Period;
  totals: InvestTotals;
  /** Entries in the period by status (all kinds). */
  failedCount: number;
  cancelledCount: number;
  /** Past plan dates in the period (up to today) with nothing recorded. */
  notRecordedCount: number;
  /** Plan dates in the period that were recorded as contributed. */
  recordedDates: number;
  perPlan: PlanBreakdown[];
}

export function analyzePeriod(data: InvestData, p: Period, today: Ymd): PeriodAnalysis {
  const inside = data.txns.filter((t) => inPeriod(t.occurred_date, p));
  const per = new Map<string, PlanBreakdown>();
  const row = (plan: InvestmentPlan) => {
    let r = per.get(plan.id);
    if (!r) { r = { planId: plan.id, name: plan.name, platform: platformLabel(plan), contributedPaise: 0, contributions: 0, redeemedPaise: 0, notRecorded: 0 }; per.set(plan.id, r); }
    return r;
  };
  const plans = new Map(data.plans.map((x) => [x.id, x]));
  for (const t of inside) {
    const plan = plans.get(t.plan_id);
    if (!plan || !settled(t)) continue;
    if (t.kind === 'contribution') { row(plan).contributedPaise += t.amount_paise; row(plan).contributions += 1; }
    if (t.kind === 'redemption') row(plan).redeemedPaise += t.amount_paise;
  }
  let notRecorded = 0; let recorded = 0;
  const lastPast = p.to < today ? p.to : today;
  if (p.from <= lastPast) {
    for (const plan of data.plans) {
      for (const d of planDateStatuses(plan, data.pauses.get(plan.id) ?? [], data.txns, p.from, lastPast, today)) {
        if (d.status === 'not_recorded') { notRecorded += 1; row(plan).notRecorded += 1; }
        if (d.status === 'done') recorded += 1;
      }
    }
  }
  return {
    period: p,
    totals: summarizeTxns(inside),
    failedCount: inside.filter((t) => t.status === 'failed').length,
    cancelledCount: inside.filter((t) => t.status === 'cancelled').length,
    notRecordedCount: notRecorded,
    recordedDates: recorded,
    perPlan: [...per.values()].filter((r) => r.contributedPaise || r.redeemedPaise || r.notRecorded)
      .sort((a, b) => b.contributedPaise - a.contributedPaise || (a.name < b.name ? -1 : 1)),
  };
}

export interface Comparison { previousPaise: number; changePaise: number; /** Change in tenths of a percent; null when the previous period had nothing. */ changeTenths: number | null }
/** Compares settled contributions with the previous period. null when the previous period has no records (not meaningful). */
export function compareContributions(current: PeriodAnalysis, previous: PeriodAnalysis): Comparison | null {
  const prev = previous.totals.contributedPaise;
  if (!prev && !previous.totals.redeemedPaise) return null;
  const change = current.totals.contributedPaise - prev;
  return { previousPaise: prev, changePaise: change, changeTenths: prev ? Math.round((change * 1000) / prev) : null };
}

// ───────────────────────── calendar ─────────────────────────

export interface CalendarEntry { planId: string; name: string; amountPaise: number; status: DateStatus }
export interface CalendarDay { date: Ymd; scheduled: CalendarEntry[]; /** Settled contributions on this day that were not for a plan date. */ extraPaise: number; extraCount: number }

/** Every day of the month that has a plan date or a contribution. */
export function calendarMonth(data: InvestData, year: number, month0: number, today: Ymd): Map<Ymd, CalendarDay> {
  const p = { from: toYmd(year, month0, 1), to: toYmd(year, month0, daysInMonth(year, month0)) };
  const days = new Map<Ymd, CalendarDay>();
  const day = (date: Ymd) => { let d = days.get(date); if (!d) { d = { date, scheduled: [], extraPaise: 0, extraCount: 0 }; days.set(date, d); } return d; };
  for (const plan of data.plans) {
    for (const s of planDateStatuses(plan, data.pauses.get(plan.id) ?? [], data.txns, p.from, p.to, today)) {
      // An archived plan's future dates are not plan dates any more (archiving opens a pause, so none appear).
      day(s.date).scheduled.push({ planId: plan.id, name: plan.name, amountPaise: plan.amount_paise, status: s.status });
    }
  }
  for (const t of data.txns) {
    if (t.kind !== 'contribution' || !settled(t) || t.scheduled_date || !inPeriod(t.occurred_date, p)) continue;
    const d = day(t.occurred_date); d.extraPaise += t.amount_paise; d.extraCount += 1;
  }
  for (const d of days.values()) d.scheduled.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return days;
}

/** The strongest status of a day, for its dot: anything not recorded in the past first, then failed, pending, upcoming, done. */
export function dayTone(d: CalendarDay): DateStatus | 'extra' | null {
  const order: DateStatus[] = ['not_recorded', 'failed', 'pending', 'upcoming', 'cancelled', 'done'];
  for (const s of order) if (d.scheduled.some((e) => e.status === s)) return s;
  return d.extraCount ? 'extra' : null;
}

// ───────────────────────── loading ─────────────────────────

/** Everything the analytics, calendar and exports read, in a few queries. */
export async function loadInvestData(db: IDatabase, scope: Scope): Promise<InvestData> {
  const plans = await listPlans(db, scope, { includeArchived: true });
  const pauses = new Map<string, PausePeriod[]>();
  for (const plan of plans) pauses.set(plan.id, await getPauses(db, scope, plan.id));
  return { plans, pauses, txns: await listInvestmentTxns(db, scope) };
}
