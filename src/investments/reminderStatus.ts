/**
 * What the Investments screen says about reminders: whether Android will let them through on time, what each past check
 * decided, and the balance status for each plan's next date. Pure; the native data comes in through sms.ts.
 */
import type { PlanView } from './planService.ts';
import { balanceState, formatMoney, requirementFor, type RuleMoney, type RulePlan } from './checkRules.ts';
import { occurrencesBetween } from './schedule.ts';

export interface InvestNativeStatus {
  notificationsEnabled: boolean;
  exactAlarms: boolean;
  /** Android 12+: exact timing is a setting the person controls. */
  exactAlarmsAdjustable: boolean;
  ignoringBatteryOptimizations: boolean;
  nextAtMs: number | null;
  planCount: number;
}

export interface InvestCheckLogEntry { planId: string; date: string; kind: 'check' | 'advance'; outcome: string; posted: boolean; checkedAt: number }

export type HealthIssueId = 'notifications' | 'exact' | 'battery';
export interface HealthIssue { id: HealthIssueId; title: string; detail: string; action: string; serious: boolean }

/** Problems in order of importance. Battery advice is only shown once there are plans to remind about. */
export function reminderHealth(s: InvestNativeStatus | null, notificationsAllowed: boolean, hasActivePlans: boolean): HealthIssue[] {
  const out: HealthIssue[] = [];
  if (!notificationsAllowed || (s && !s.notificationsEnabled)) {
    out.push({ id: 'notifications', serious: true, title: 'Notifications are off', detail: 'Velnora can’t warn you about a low balance until notifications are allowed.', action: 'Allow notifications' });
  }
  if (!s) return out;
  if (s.exactAlarmsAdjustable && !s.exactAlarms) {
    out.push({ id: 'exact', serious: false, title: 'Reminders may arrive late', detail: 'Allow “Alarms & reminders” so checks run at the time you chose. Without it Android may delay them.', action: 'Allow exact timing' });
  }
  if (hasActivePlans && !s.ignoringBatteryOptimizations) {
    out.push({ id: 'battery', serious: false, title: 'Battery saver can block reminders', detail: 'Some phones stop apps in the background. If reminders don’t arrive, set Velnora to “Unrestricted” or “Don’t optimise”.', action: 'Battery settings' });
  }
  return out;
}

export const OUTCOME_LABELS: Record<string, string> = {
  low: 'Balance may be too low: alerted',
  sufficient: 'Balance enough: no alert',
  ok: 'Balance enough: reminded',
  unknown: 'Balance not verified: told you',
  unknown_silent: 'Balance not verified: no alert',
  reminder: 'Reminder',
  confirm: 'Asked you to check the balance',
  covered: 'Included in an earlier alert',
};

/** "Low balance alert" / "… (not shown: notifications off)". Shown never means paid. */
export function describeCheck(e: InvestCheckLogEntry): string {
  const label = OUTCOME_LABELS[e.outcome] ?? 'Checked';
  const day = e.kind === 'advance' ? ' (day before)' : '';
  const wanted = ['low', 'ok', 'unknown', 'reminder', 'confirm'].includes(e.outcome);
  return `${label}${day}${wanted && !e.posted ? ' (not shown: notifications were off)' : ''}`;
}

export type BalanceLineState = 'enough' | 'low' | 'unknown' | 'no_account' | 'not_checked';
export interface BalanceLine { state: BalanceLineState; text: string }

/**
 * The balance status for a plan's next date, by the same rules the alarm uses: everything due from that account that
 * day plus the largest buffer. Only smart plans get a verdict; nothing is claimed from a stale or unverified balance.
 */
export function balanceLineFor(view: PlanView, all: readonly PlanView[], balance: { amount_paise: number; captured_at: string; reliable: 0 | 1; estimated?: boolean } | null,
  staleHours: number, money: RuleMoney, now: Date): BalanceLine | null {
  if (view.state !== 'active' || !view.next) return null;
  if (view.plan.check_mode !== 'smart') return { state: 'not_checked', text: view.plan.check_mode === 'reminder' ? 'Reminder only: balance not checked' : 'You confirm the balance yourself' };
  if (view.funding === 'missing' || !view.account) return { state: 'no_account', text: 'No bank account to check' };
  const date = view.next.date;
  const sameAccount = all.filter((v) => v.state === 'active' && v.funding !== 'missing' && v.account?.id === view.account!.id);
  const plans: RulePlan[] = sameAccount.map((v) => ({
    id: v.plan.id, name: v.plan.name, amountPaise: v.plan.amount_paise, frequency: v.plan.frequency, accountId: v.account!.id, accountLabel: '',
    bufferPaise: v.plan.buffer_paise, mode: v.plan.check_mode, platformLabel: '', word: '',
  }));
  const occurrences = sameAccount.flatMap((v) => (occurrencesBetween(v.plan, date, date, v.pauses).length ? [{ planId: v.plan.id, date }] : []));
  const req = requirementFor(plans, occurrences, view.account.id, date);
  const at = balance ? Date.parse(balance.captured_at) : NaN;
  const b = balance && Number.isFinite(at) ? { amountPaise: balance.amount_paise, capturedAtMs: at, reliable: balance.reliable === 1 } : null;
  const state = balanceState(b, now.getTime(), staleHours);
  // The buffer is on top of the investment (spec section 5): show the sum, so "needs ₹1,100" is never a mystery.
  const need = `${formatMoney(req.requiredPaise, money)}${req.bufferPaise > 0 ? ` (${formatMoney(req.investPaise, money)} + ${formatMoney(req.bufferPaise, money)} buffer)` : ''}`;
  const others = req.plans.length > 1 ? ` for ${req.plans.length} plans` : '';
  if (state !== 'fresh') return { state: 'unknown', text: !b ? `Balance not set · needs ${need}${others}` : `Balance not verified · needs ${need}${others}` };
  const word = balance?.estimated ? 'Estimated balance' : 'Balance';
  return b!.amountPaise < req.requiredPaise
    ? { state: 'low', text: `${word} ${formatMoney(b!.amountPaise, money)} may be too low · needs ${need}${others}` }
    : { state: 'enough', text: `${word} ${formatMoney(b!.amountPaise, money)} covers ${need}${others}` };
}
