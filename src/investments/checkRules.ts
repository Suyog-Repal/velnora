/**
 * What to tell the person when an investment check comes due. Pure, no I/O.
 *
 * This file has a twin: modules/velnora-sms/.../VelnoraInvestRules.kt runs the same rules natively at alarm time (with
 * the app closed). Both are tested against the same cases in src/investments/__tests__/checkVectors.json, so a change
 * here needs the same change there, and a new case in the vectors.
 *
 * Rules (spec section 5):
 * - required = every plan debited from that account on that date (whatever its time or mode) + the largest buffer
 *   among them, counted once. Different accounts are never added together.
 * - smart: a fresh, reliable balance below required -> one low-balance alert naming the total and the plans; at or above
 *   -> silence (or a plain reminder if the person asked for one). Stale, unreliable or missing -> never a sufficiency
 *   claim either way: a neutral "couldn't verify" note only if that option is on.
 * - reminder: a plain reminder, no balance claim.  manual: ask the person to check and update the balance.
 * - A notification is a reminder only: nothing here marks anything paid.
 */
import type { CheckMode, Frequency } from './types.ts';

export type CheckKind = 'check' | 'advance';
export type BalanceState = 'fresh' | 'stale' | 'unknown';

export interface RulePlan {
  id: string; name: string; amountPaise: number; frequency: Frequency; accountId: string | null; accountLabel: string;
  bufferPaise: number; mode: CheckMode; platformLabel: string;
  /** What one payment is called in messages: "SIP" for mutual funds, otherwise "investment". */
  word: string;
}
/** estimated: the last stated balance moved by the payments tagged since (accountBalanceService.currentBalance); the text says so. */
export interface RuleBalance { amountPaise: number; capturedAtMs: number; reliable: boolean; estimated?: boolean }
export interface RuleMoney { symbol: string; groupSeparator: string; indianGrouping: boolean }
export interface RulePrefs { staleHours: number; unknownAlert: boolean; generalReminder: boolean; money: RuleMoney }
export interface RuleOccurrence { planId: string; date: string }
export interface DueEvent { planId: string; date: string; kind: CheckKind }

export type NotificationType = 'low' | 'unknown' | 'reminder' | 'ok' | 'confirm';
export type Outcome = NotificationType | 'sufficient' | 'unknown_silent' | 'covered';
export interface RuleNotification { key: string; type: NotificationType; title: string; body: string; planIds: string[] }
export interface RuleOutcome { planId: string; date: string; kind: CheckKind; outcome: Outcome }
export interface RuleResult { notifications: RuleNotification[]; outcomes: RuleOutcome[] }

export interface RuleInput {
  plans: RulePlan[]; occurrences: RuleOccurrence[]; balances: Record<string, RuleBalance>; prefs: RulePrefs; due: DueEvent[]; nowMs: number;
}

const HOUR_MS = 3_600_000;

export function formatMoney(paise: number, m: RuleMoney): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const whole = String(Math.floor(abs / 100));
  const frac = abs % 100;
  let grouped: string;
  if (whole.length <= 3) grouped = whole;
  else if (m.indianGrouping) {
    const head = whole.slice(0, -3);
    grouped = `${head.replace(/\B(?=(\d{2})+(?!\d))/g, m.groupSeparator)}${m.groupSeparator}${whole.slice(-3)}`;
  } else grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, m.groupSeparator);
  return `${sign}${m.symbol}${grouped}${frac ? `.${String(frac).padStart(2, '0')}` : ''}`;
}

/** Same wording as accountBalanceService.relativeAge. */
export function ageText(ageMs: number): string {
  const min = Math.floor(ageMs / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** Same rule as accountBalanceService.balanceFreshness. */
export function balanceState(b: RuleBalance | null | undefined, nowMs: number, staleHours: number): BalanceState {
  if (!b || !b.reliable) return 'unknown';
  return Math.max(0, nowMs - b.capturedAtMs) > staleHours * HOUR_MS ? 'stale' : 'fresh';
}

export interface Requirement { plans: RulePlan[]; investPaise: number; bufferPaise: number; requiredPaise: number }

/** Everything debited from one account on one date, plus the largest buffer once. */
export function requirementFor(plans: readonly RulePlan[], occurrences: readonly RuleOccurrence[], accountId: string, date: string): Requirement {
  const ids = new Set(occurrences.filter((o) => o.date === date).map((o) => o.planId));
  const day = plans.filter((p) => p.accountId === accountId && ids.has(p.id)).sort((a, b) => byName(a, b));
  const investPaise = day.reduce((s, p) => s + p.amountPaise, 0);
  const bufferPaise = day.reduce((m, p) => Math.max(m, p.bufferPaise), 0);
  return { plans: day, investPaise, bufferPaise, requiredPaise: investPaise + bufferPaise };
}

/** Code-unit order (not locale order), so the Kotlin twin sorts identically. */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: RulePlan, b: RulePlan) => cmp(a.name, b.name) || cmp(a.id, b.id);

const FREQ_WORD: Record<Frequency, string> = { daily: 'daily', weekly: 'weekly', monthly: 'monthly' };

/** Evaluates the events that are due now. One notification per account, date, kind and type; outcomes for every event. */
export function evaluateDue(input: RuleInput): RuleResult {
  const { plans, occurrences, balances, prefs, nowMs } = input;
  const byId = new Map(plans.map((p) => [p.id, p]));
  const money = (p: number) => formatMoney(p, prefs.money);
  const notifications: RuleNotification[] = [];
  const outcomes: RuleOutcome[] = [];
  const seen = new Set<string>();

  // Group due events by (funding account, date, kind); a plan without an account is its own group.
  const groups = new Map<string, { accountId: string | null; date: string; kind: CheckKind; plans: RulePlan[] }>();
  for (const e of input.due) {
    const plan = byId.get(e.planId);
    const dedupe = `${e.planId}|${e.date}|${e.kind}`;
    if (!plan || seen.has(dedupe)) continue;
    seen.add(dedupe);
    const gk = `${plan.accountId ? `acct:${plan.accountId}` : `plan:${plan.id}`}|${e.date}|${e.kind}`;
    const g = groups.get(gk) ?? { accountId: plan.accountId, date: e.date, kind: e.kind, plans: [] };
    g.plans.push(plan);
    groups.set(gk, g);
  }

  const ordered = [...groups.entries()].sort(([a], [b]) => cmp(a, b));
  for (const [gk, g] of ordered) {
    const when = g.kind === 'advance' ? 'tomorrow' : 'today';
    const When = g.kind === 'advance' ? 'Tomorrow' : 'Today';
    const sorted = [...g.plans].sort((a, b) => byName(a, b));
    const acct = sorted[0].accountLabel;
    const out = (p: RulePlan, outcome: Outcome) => outcomes.push({ planId: p.id, date: g.date, kind: g.kind, outcome });
    const push = (type: NotificationType, title: string, body: string, ps: RulePlan[]) =>
      notifications.push({ key: `${type}|${gk}`, type, title, body, planIds: ps.map((p) => p.id) });
    const subject = (ps: RulePlan[]) => (ps.length === 1
      ? `${ps[0].name} (${money(ps[0].amountPaise)}) is`
      : `${ps.map((p) => `${p.name} ${money(p.amountPaise)}`).join(', ')} (${money(ps.reduce((s, p) => s + p.amountPaise, 0))} in total) are`);

    const smart = sorted.filter((p) => p.mode === 'smart');
    const reminder = sorted.filter((p) => p.mode === 'reminder');
    const manual = sorted.filter((p) => p.mode === 'manual');

    if (smart.length) {
      if (!g.accountId) {
        for (const p of smart) {
          if (prefs.unknownAlert) {
            push('unknown', `${p.name}: no bank account to check`, `${p.name} (${money(p.amountPaise)}) is due ${when}, but it has no bank account for Velnora to check. Choose one in Velnora.`, [p]);
            out(p, 'unknown');
          } else out(p, 'unknown_silent');
        }
      } else {
        const req = requirementFor(plans, occurrences, g.accountId, g.date);
        const bal = balances[g.accountId];
        const state = balanceState(bal, nowMs, prefs.staleHours);
        if (state !== 'fresh') {
          if (prefs.unknownAlert) {
            const why = !bal ? `No ${acct} balance is saved in Velnora.`
              : !bal.reliable ? `The last ${acct} balance couldn't be verified.`
              : `The last ${acct} balance is from ${ageText(Math.max(0, nowMs - bal.capturedAtMs))}.`;
            push('unknown', `Couldn't verify your ${acct} balance`, `${why} ${subject(smart)} due ${when}. Update the balance in Velnora so it can check for you.`, smart);
            for (const p of smart) out(p, 'unknown');
          } else for (const p of smart) out(p, 'unknown_silent');
        } else if (bal!.amountPaise < req.requiredPaise) {
          const breakdown = req.plans.length === 1
            ? `your ${money(req.plans[0].amountPaise)} ${FREQ_WORD[req.plans[0].frequency]} ${req.plans[0].word} (${req.plans[0].name}) ${when}`
            : `${when}'s investments: ${req.plans.map((p) => `${p.name} ${money(p.amountPaise)}`).join(', ')}`;
          const bufferNote = req.bufferPaise > 0 ? ` (${money(req.investPaise)} + ${money(req.bufferPaise)} safety buffer)` : '';
          push('low', `${acct} balance may be too low`,
            `Your ${acct} balance may be insufficient for ${breakdown}. Please maintain at least ${money(req.requiredPaise)} in this account${bufferNote}. ${bal!.estimated ? 'Estimated balance' : 'Last balance'}: ${money(bal!.amountPaise)}, ${ageText(Math.max(0, nowMs - bal!.capturedAtMs))}.`,
            smart);
          for (const p of smart) out(p, 'low');
          // The alert already named every smart plan on this account and date: their own checks later today stay quiet.
          for (const p of req.plans) if (p.mode === 'smart' && !smart.includes(p)) out(p, 'covered');
        } else if (prefs.generalReminder) {
          push('ok', `${When}: ${smart.length === 1 ? `${money(smart[0].amountPaise)} ${smart[0].name}` : `${smart.length} investments`}`,
            `${subject(smart)} due ${when}, paid from ${acct}. Your ${bal!.estimated ? 'estimated' : 'last'} ${acct} balance (${money(bal!.amountPaise)}, ${ageText(Math.max(0, nowMs - bal!.capturedAtMs))}) covers it. Velnora doesn't make the payment.`, smart);
          for (const p of smart) out(p, 'ok');
        } else for (const p of smart) out(p, 'sufficient');
      }
    }

    if (reminder.length) {
      const where = [...new Set(reminder.map((p) => p.platformLabel))].join(', ');
      push('reminder', `${When}: ${reminder.length === 1 ? `${money(reminder[0].amountPaise)} ${reminder[0].name}` : `${reminder.length} investments`}`,
        `${subject(reminder)} due ${when} on ${where}${g.accountId ? `, paid from ${acct}` : ""}. This is a reminder only: Velnora doesn't make the payment.`, reminder);
      for (const p of reminder) out(p, 'reminder');
    }

    if (manual.length) {
      const need = g.accountId ? requirementFor(plans, occurrences, g.accountId, g.date) : null;
      const amount = need ? need.requiredPaise : manual.reduce((s, p) => s + p.amountPaise, 0);
      const bufferNote = need && need.bufferPaise > 0 ? ` (including a ${money(need.bufferPaise)} safety buffer)` : '';
      push('confirm', g.accountId ? `Check your ${acct} balance` : `Check your bank balance`,
        `${subject(manual)} due ${when}. Make sure ${g.accountId ? acct : "the bank account"} has at least ${money(amount)}${bufferNote}, then update the balance in Velnora.`, manual);
      for (const p of manual) out(p, 'confirm');
    }
  }
  return { notifications, outcomes };
}
