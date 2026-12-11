import type { CaptureSource, DetectionSource, TransactionKind, VerificationStatus } from '../db/types.ts';

/**
 * The one definition of how a ledger row counts towards money totals. SQL and in-memory versions must stay equivalent:
 * - possible duplicates count nowhere until the person resolves them
 * - internal transfers are neither income nor expense
 * - refunds and reversals are money back, not income
 * - cash withdrawals count as spending (money left the bank for cash)
 * - a row the person linked to an investment contribution or redemption is neither: it moved money between their own
 *   assets. It still moves the recorded cash balance (SQL_IS_INVESTMENT_FLOW), because the money did leave or reach the bank.
 * Failed and pending bank messages never become rows at all (see the parser).
 */
const NOT_DUPLICATE = 'possible_duplicate_of IS NULL';
const KIND = "COALESCE(txn_kind, 'payment')";
/** Linked to an investment (a local-only table: the ledger row itself is unchanged and syncs as before). */
const INVESTMENT_LINKED = 'id IN (SELECT transaction_id FROM investment_txn_links)';
const NOT_INVESTMENT = `NOT ${INVESTMENT_LINKED}`;

export const SQL_COUNTS_AS_EXPENSE = `(direction = 'expense' AND ${KIND} != 'transfer' AND ${NOT_DUPLICATE} AND ${NOT_INVESTMENT})`;
export const SQL_COUNTS_AS_INCOME = `(direction = 'income' AND ${KIND} NOT IN ('transfer', 'refund', 'reversal') AND ${NOT_DUPLICATE} AND ${NOT_INVESTMENT})`;
export const SQL_COUNTS_AS_REFUND = `(direction = 'income' AND ${KIND} IN ('refund', 'reversal') AND ${NOT_DUPLICATE} AND ${NOT_INVESTMENT})`;
/** Money into or out of an investment: not income or spending, but real cash movement (counted in the recorded balance). */
export const SQL_IS_INVESTMENT_FLOW = `(${KIND} != 'transfer' AND ${NOT_DUPLICATE} AND ${INVESTMENT_LINKED})`;

type Countable = { direction: string; txn_kind?: TransactionKind; possible_duplicate_of?: string | null; investment_linked?: boolean | number | null };

export function isNonSpending(t: Pick<Countable, 'txn_kind' | 'investment_linked'>): boolean {
  return t.txn_kind === 'transfer' || !!t.investment_linked;
}

export function countsAsExpense(t: Countable): boolean {
  return t.direction === 'expense' && !isNonSpending(t) && !t.possible_duplicate_of;
}

export function countsAsIncome(t: Countable): boolean {
  return t.direction === 'income' && !isNonSpending(t) && !['refund', 'reversal'].includes(t.txn_kind ?? 'payment') && !t.possible_duplicate_of;
}

/** Refunds and reversals: money back. Not income, but included in net cash flow (mirrors SQL_COUNTS_AS_REFUND). */
export function countsAsRefund(t: Countable): boolean {
  return t.direction === 'income' && ['refund', 'reversal'].includes(t.txn_kind ?? 'payment') && !t.possible_duplicate_of && !t.investment_linked;
}

/** Mirrors SQL_IS_INVESTMENT_FLOW. */
export function countsAsInvestmentFlow(t: Countable): boolean {
  return !!t.investment_linked && (t.txn_kind ?? 'payment') !== 'transfer' && !t.possible_duplicate_of;
}

export const KIND_LABELS: Record<TransactionKind, string> = {
  payment: 'Payment', refund: 'Refund', reversal: 'Reversal', transfer: 'Own transfer', cash_withdrawal: 'Cash withdrawal',
};

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  detected: 'Detected', needs_review: 'Needs review', verified: 'Verified', reconciled: 'Reconciled',
};

const CAPTURE_LABELS: Record<CaptureSource, string> = {
  manual: 'Manual', sms: 'SMS', notification: 'Notification', csv_import: 'Statement',
};

/** Short uppercase origin for list rows: where the row came from, plus the other channels that confirmed it. */
export function sourceLabel(t: { source: string; capture_source?: CaptureSource | null; detected_via?: DetectionSource[]; payment_app?: string | null }): string {
  if (t.source === 'manual' && !t.detected_via?.length) return 'MANUAL';
  const via = t.detected_via ?? [];
  const parts: string[] = [];
  if (via.includes('sms')) parts.push('SMS');
  if (via.includes('truecaller_notification')) parts.push('TRUECALLER');
  if (via.includes('payment_notification')) parts.push((t.payment_app ?? 'APP').toUpperCase());
  if (via.includes('csv_import')) parts.push('STATEMENT');
  if (parts.length) return parts.join(' + ');
  return CAPTURE_LABELS[t.capture_source ?? (t.source === 'sms' ? 'sms' : 'manual')].toUpperCase();
}

/**
 * The ONE source of "what counts as my spending" (defined in migration 11). Same columns as `transactions`, so a spending query only
 * swaps its FROM: an expense that is split counts only the owner's share, and a split expense a friend paid for (no bank transaction)
 * counts the owner's share on its own date and category. Settlements are not in it. Cash balance (money actually moved) must keep
 * reading `transactions`, because the bank saw the full amount.
 */
export const SPEND_VIEW = 'v_spend';
