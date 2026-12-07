/**
 * Hands investment reminders to Android. The native side cannot read Velnora's database (a second SQLite copy in the
 * same process could corrupt it), so this builds a small, self-contained copy of what the alarm needs and replaces the
 * native one in a single call:
 *   - active plans only (paused, completed, archived and deleted plans are simply absent, so their alarms disappear);
 *   - each plan's dates for the next HORIZON_DAYS, computed by the tested schedule functions (Kotlin never does date
 *     arithmetic of its own; it only turns a date and a local time into an instant, at schedule time, on the phone's clock);
 *   - the latest balance of each funding account, and the reminder options.
 * The native engine (VelnoraInvestAlarms.kt) then evaluates checkRules' Kotlin twin when an alarm fires, with or
 * without the app running.
 *
 * Local only: the copy lives in an app-private native database and never leaves the phone.
 */
import type { IDatabase } from '../db/types.ts';
import type { Scope } from '../services/categoryService.ts';
import { currentBalance, getStaleHours, onAccountDataChanged } from '../services/accountBalanceService.ts';
import { onInvestmentTxnsChanged, reconcileLinkedEntries } from './txnService.ts';
import { accountLabel } from '../services/accountService.ts';
import { localYmd } from '../services/dateUtils.ts';
import { CURRENCIES, activeCurrency, type CurrencyInfo } from '../ui/currency.ts';
import type { RuleBalance, RuleMoney, RuleOccurrence, RulePlan, RulePrefs } from './checkRules.ts';
import { getNotifyPrefs } from './notifyPrefs.ts';
import { listPlanViews, onPlansChanged } from './planService.ts';
import { addDays, occurrencesBetween } from './schedule.ts';
import { platformLabel } from './types.ts';

/** How far ahead dates are handed over. Refreshed at every app start, so only a phone whose app is never opened runs out. */
export const HORIZON_DAYS = 400;
export const MIRROR_VERSION = 1;

export interface MirrorPlan extends RulePlan { reminderTime: string }
export interface InvestMirror {
  version: number;
  /** '' for the guest. The native side keeps one person's reminders at a time. */
  owner: string;
  plans: MirrorPlan[];
  occurrences: RuleOccurrence[];
  balances: Record<string, RuleBalance>;
  prefs: RulePrefs & { advanceReminder: boolean };
  builtAt: string;
}

/** The grouping the app's formatMinor produces for a currency, in a form Kotlin can apply without locale data. */
export function moneyFormatFor(c: CurrencyInfo): RuleMoney {
  const sample = (1234567).toLocaleString(c.locale);
  const sep = /[^0-9]/.exec(sample)?.[0] ?? '';
  return { symbol: c.symbol, groupSeparator: sep, indianGrouping: !!sep && sample === `12${sep}34${sep}567` };
}

export async function buildMirror(db: IDatabase, scope: Scope, now: Date, currency: CurrencyInfo = activeCurrency()): Promise<InvestMirror> {
  const today = localYmd(now);
  const from = addDays(today, -1); // yesterday: a late alarm just after midnight still finds its date
  const to = addDays(today, HORIZON_DAYS);
  const views = (await listPlanViews(db, scope, now)).filter((v) => v.state === 'active');
  const plans: MirrorPlan[] = [];
  const occurrences: RuleOccurrence[] = [];
  const balances: Record<string, RuleBalance> = {};
  // A plan date already recorded as paid (or pending) needs no balance check or reminder: it is left out, so it is not
  // part of any requirement either. Failed and cancelled attempts keep the date (the money may still be needed).
  const recorded = new Set((await db.getAllAsync<{ plan_id: string; scheduled_date: string }>(
    `SELECT plan_id, scheduled_date FROM investment_transactions WHERE scheduled_date >= ? AND deleted_at IS NULL AND status IN ('pending', 'completed', 'confirmed')
       AND (user_id = ? OR (user_id IS NULL AND ? IS NULL))`, from, scope, scope)).map((x) => `${x.plan_id}|${x.scheduled_date}`));
  for (const v of views) {
    const p = v.plan;
    const account = v.funding === 'missing' ? null : v.account;
    plans.push({
      id: p.id, name: p.name, amountPaise: p.amount_paise, frequency: p.frequency, accountId: account?.id ?? null, accountLabel: account ? accountLabel(account) : '',
      bufferPaise: p.buffer_paise, mode: p.check_mode, platformLabel: platformLabel(p), word: p.investment_type === 'mutual_fund' ? 'SIP' : 'investment', reminderTime: p.reminder_time,
    });
    for (const date of occurrencesBetween(p, from, to, v.pauses, HORIZON_DAYS + 2)) if (!recorded.has(`${p.id}|${date}`)) occurrences.push({ planId: p.id, date });
    if (account && !(account.id in balances)) {
      const snap = await currentBalance(db, scope, account.id, now);
      const at = snap ? Date.parse(snap.captured_at) : NaN;
      if (snap && Number.isFinite(at)) balances[account.id] = { amountPaise: snap.amount_paise, capturedAtMs: at, reliable: snap.reliable === 1, ...(snap.estimated ? { estimated: true } : {}) };
    }
  }
  const notify = await getNotifyPrefs(db);
  return {
    version: MIRROR_VERSION, owner: scope ?? '', plans, occurrences, balances, builtAt: now.toISOString(),
    prefs: { staleHours: await getStaleHours(db), unknownAlert: notify.unknownAlert, generalReminder: notify.generalReminder, advanceReminder: notify.advanceReminder, money: moneyFormatFor(currency) },
  };
}

// ───────────────────────── keeping the native copy current ─────────────────────────

/** The native side (null off Android or in a build without it). */
export interface InvestAlarmPort {
  /** Replaces the whole native copy and re-arms the alarm. False if it could not be stored. */
  replace(json: string): Promise<boolean> | boolean;
  /** Whose reminders the native copy holds ('' = guest), or null if it was never set. */
  owner(): string | null;
}

interface SyncDeps { port: InvestAlarmPort | null; getDb: () => IDatabase; currencyCode?: () => Promise<string | null> }
let deps: SyncDeps | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let pending: { scope: Scope; claim: boolean } | null = null;
let running: Promise<void> = Promise.resolve();
const DEBOUNCE_MS = 400;

export type SyncResult = 'synced' | 'skipped_owner' | 'unavailable' | 'failed';

/**
 * Rebuilds and hands over the copy now. `claim` makes this person the owner (app start, sign-in, sign-out). Without it
 * (a change made in the background, e.g. a balance from an SMS) the copy is only refreshed if it already belongs to this
 * person, so a background change for someone else never replaces the signed-in person's reminders.
 */
export async function syncInvestmentAlarmsNow(scope: Scope, claim: boolean, now = new Date()): Promise<SyncResult> {
  if (!deps?.port) return 'unavailable';
  const port = deps.port;
  try {
    if (!claim && port.owner() !== (scope ?? '')) return 'skipped_owner';
    const code = deps.currencyCode ? await deps.currencyCode().catch(() => null) : null;
    const currency = CURRENCIES.find((c) => c.code === code) ?? activeCurrency();
    // A linked entry whose bank payment was deleted must not keep its plan date marked as recorded.
    await reconcileLinkedEntries(deps.getDb(), scope, now).catch(() => undefined);
    const mirror = await buildMirror(deps.getDb(), scope, now, currency);
    return (await port.replace(JSON.stringify(mirror))) ? 'synced' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Debounced: many changes in a row (an import, a burst of SMS) become one hand-over. A claim is never downgraded. */
export function requestInvestmentAlarmSync(scope: Scope, claim = false): void {
  if (!deps?.port) return;
  pending = pending && pending.scope === scope ? { scope, claim: pending.claim || claim } : { scope, claim };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const job = pending; pending = null;
    if (job) running = running.then(() => syncInvestmentAlarmsNow(job.scope, job.claim)).then(() => undefined, () => undefined);
  }, DEBOUNCE_MS);
}

/** Wires plan, balance and account changes to the native copy. Called once per JS context (app and background tasks). */
export function installInvestmentAlarmSync(next: SyncDeps): () => void {
  deps = next;
  const offPlans = onPlansChanged((scope) => requestInvestmentAlarmSync(scope));
  const offAccounts = onAccountDataChanged((scope) => requestInvestmentAlarmSync(scope));
  const offTxns = onInvestmentTxnsChanged((scope) => requestInvestmentAlarmSync(scope));
  return () => { offPlans(); offAccounts(); offTxns(); deps = null; };
}

/** For tests: waits for a scheduled hand-over to finish. */
export async function flushInvestmentAlarmSync(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; const job = pending; pending = null; if (job) running = running.then(() => syncInvestmentAlarmsNow(job.scope, job.claim)).then(() => undefined); }
  await running;
}
