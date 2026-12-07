/**
 * Investment transactions (local only, never queued for sync): what actually happened, kept apart from planned reminders.
 *
 * Accounting rules (spec section 8):
 * - a contribution moves money from a bank account into an investment: it is not spending;
 * - a redemption moves it back: it is not income. A realized gain or loss is only worked out when the person stated what
 *   the redeemed units cost (cost_basis_paise); otherwise it is shown as unknown, never guessed;
 * - nothing here invents a valuation, NAV or return.
 *
 * Double counting: a bank debit (or credit) the person confirms IS a contribution (or redemption) gets a row in
 * investment_txn_links. ledgerRules.ts then leaves it out of income and spending everywhere, and the ledger row itself is
 * not changed, so it syncs exactly as before. Nothing is ever linked automatically: a payment to PhonePe or Groww may be
 * anything, so the person picks it.
 */
import { generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { IDatabase, TransactionEntity } from '../db/types.ts';
import type { Scope } from '../services/categoryService.ts';
import type { AccountProfile } from '../services/accountService.ts';
import { localYmd, parseYmd, type Ymd } from '../services/dateUtils.ts';
import { occurrencesBetween } from './schedule.ts';
import type { InvestmentPlan, PausePeriod } from './types.ts';

export type InvestTxnKind = 'contribution' | 'redemption' | 'dividend' | 'fee' | 'realized_gain' | 'realized_loss' | 'adjustment';
export type InvestTxnStatus = 'pending' | 'completed' | 'failed' | 'cancelled' | 'confirmed';
export type InvestTxnSource = 'manual' | 'sms' | 'statement' | 'verified_integration';

export const TXN_KIND_LABELS: Record<InvestTxnKind, string> = {
  contribution: 'Contribution', redemption: 'Redemption', dividend: 'Dividend / interest', fee: 'Fee',
  realized_gain: 'Realized gain', realized_loss: 'Realized loss', adjustment: 'Adjustment',
};
export const TXN_STATUS_LABELS: Record<InvestTxnStatus, string> = {
  pending: 'Pending', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled', confirmed: 'Confirmed by you',
};
export const TXN_SOURCE_LABELS: Record<InvestTxnSource, string> = {
  manual: 'Entered by you', sms: 'From a bank SMS', statement: 'From a statement', verified_integration: 'Verified integration',
};
/** The kinds a person enters by hand, in the order offered. */
export const MANUAL_KINDS: InvestTxnKind[] = ['contribution', 'redemption', 'dividend', 'fee', 'realized_gain', 'realized_loss', 'adjustment'];
/** Money that went in or came out (counted in the totals). Pending is shown apart; failed and cancelled count nowhere. */
const SETTLED: readonly InvestTxnStatus[] = ['completed', 'confirmed'];

export interface InvestmentTransaction {
  id: string;
  user_id: string | null;
  plan_id: string;
  kind: InvestTxnKind;
  amount_paise: number;
  occurred_at: string;
  occurred_date: Ymd;
  scheduled_date: Ymd | null;
  account_id: string | null;
  platform: string;
  platform_name: string | null;
  status: InvestTxnStatus;
  source: InvestTxnSource;
  cost_basis_paise: number | null;
  external_ref: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** The ledger row this was recorded from (null when entered by hand). */
  transaction_id: string | null;
}

export interface InvestTxnInput {
  plan_id: string;
  kind: InvestTxnKind;
  amount_paise: number;
  /** ISO instant. */
  occurred_at: string;
  scheduled_date?: Ymd | null;
  account_id?: string | null;
  status: InvestTxnStatus;
  cost_basis_paise?: number | null;
  external_ref?: string | null;
  notes?: string | null;
}

export class InvestTxnError extends Error {}

const MAX_PAISE = 1_000_000_000_00; // ₹100 crore: a redemption can be much larger than one instalment
const MAX_NOTES = 500;
const MAX_REF = 80;
const scopeWhere = '(user_id = ? OR (user_id IS NULL AND ? IS NULL))';
const SELECT_TXN = `SELECT t.*, l.transaction_id AS transaction_id FROM investment_transactions t
  LEFT JOIN investment_txn_links l ON l.investment_txn_id = t.id`;

type Listener = (scope: Scope) => void;
const listeners = new Set<Listener>();
/** Called after every investment transaction change and every link change. */
export function onInvestmentTxnsChanged(listener: Listener): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
const notify = (scope: Scope) => { for (const l of [...listeners]) { try { l(scope); } catch { /* never breaks a save */ } } };

async function inTransaction<T>(db: IDatabase, task: () => Promise<T>): Promise<T> {
  return withWriteLock(async () => {
    await db.execAsync('BEGIN TRANSACTION');
    try { const out = await task(); await db.execAsync('COMMIT'); return out; }
    catch (e) { await db.execAsync('ROLLBACK'); throw e; }
  });
}

// ───────────────────────── validation ─────────────────────────

export interface ValidTxn {
  kind: InvestTxnKind; amount_paise: number; occurred_at: string; occurred_date: Ymd; scheduled_date: Ymd | null;
  account_id: string | null; status: InvestTxnStatus; cost_basis_paise: number | null; external_ref: string | null; notes: string | null;
}

/** Checks what the person entered. Throws InvestTxnError with a message for the screen. */
export function validateTxnInput(input: InvestTxnInput, now: Date = new Date()): ValidTxn {
  if (!MANUAL_KINDS.includes(input.kind)) throw new InvestTxnError('Choose what kind of transaction this is.');
  if (!(['pending', 'completed', 'failed', 'cancelled', 'confirmed'] as const).includes(input.status)) throw new InvestTxnError('Choose a status.');
  const amount = input.amount_paise;
  if (!Number.isSafeInteger(amount) || amount === 0) throw new InvestTxnError('Enter an amount.');
  if (input.kind !== 'adjustment' && amount < 0) throw new InvestTxnError('Enter the amount without a minus sign.');
  if (Math.abs(amount) > MAX_PAISE) throw new InvestTxnError('That amount looks too large. Check it and try again.');
  const at = new Date(input.occurred_at);
  if (Number.isNaN(at.getTime())) throw new InvestTxnError('Enter a valid date.');
  // A completed transaction cannot be in the future; a pending one (an order placed for later) can.
  if (input.status !== 'pending' && at.getTime() > now.getTime() + 5 * 60_000) throw new InvestTxnError('A completed transaction cannot be dated in the future. Mark it pending instead.');
  const scheduled = input.scheduled_date ?? null;
  if (scheduled !== null) {
    if (input.kind !== 'contribution') throw new InvestTxnError('Only a contribution belongs to a plan date.');
    if (!parseYmd(scheduled)) throw new InvestTxnError('That plan date is not valid.');
  }
  let cost: number | null = input.cost_basis_paise ?? null;
  if (cost !== null) {
    if (input.kind !== 'redemption') cost = null;
    else if (!Number.isSafeInteger(cost) || cost < 0 || cost > MAX_PAISE) throw new InvestTxnError('Enter what the redeemed units cost, or leave it empty.');
  }
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > MAX_NOTES) throw new InvestTxnError(`Keep notes under ${MAX_NOTES} characters.`);
  const ref = input.external_ref?.trim() || null;
  if (ref && ref.length > MAX_REF) throw new InvestTxnError(`Keep the reference under ${MAX_REF} characters.`);
  return {
    kind: input.kind, amount_paise: amount, occurred_at: at.toISOString(), occurred_date: localYmd(at), scheduled_date: scheduled,
    account_id: input.account_id ?? null, status: input.status, cost_basis_paise: cost, external_ref: ref, notes,
  };
}

// ───────────────────────── reads ─────────────────────────

export async function getInvestmentTxn(db: IDatabase, scope: Scope, id: string): Promise<InvestmentTransaction | null> {
  return db.getFirstAsync<InvestmentTransaction>(`${SELECT_TXN} WHERE t.id = ? AND t.deleted_at IS NULL AND (t.user_id = ? OR (t.user_id IS NULL AND ? IS NULL))`, id, scope, scope);
}

/** Newest first. from/to are inclusive local dates. Transactions of deleted plans are left out. */
export async function listInvestmentTxns(db: IDatabase, scope: Scope, opts: { planId?: string; from?: Ymd | null; to?: Ymd | null } = {}): Promise<InvestmentTransaction[]> {
  const where = ['t.deleted_at IS NULL', '(t.user_id = ? OR (t.user_id IS NULL AND ? IS NULL))', 't.plan_id IN (SELECT id FROM investment_plans WHERE deleted_at IS NULL)'];
  const args: (string | null)[] = [scope, scope];
  if (opts.planId) { where.push('t.plan_id = ?'); args.push(opts.planId); }
  if (opts.from) { where.push('t.occurred_date >= ?'); args.push(opts.from); }
  if (opts.to) { where.push('t.occurred_date <= ?'); args.push(opts.to); }
  return db.getAllAsync<InvestmentTransaction>(`${SELECT_TXN} WHERE ${where.join(' AND ')} ORDER BY t.occurred_at DESC, t.created_at DESC`, ...args);
}

/** Ids of ledger rows recorded as investments (they count as neither income nor spending). */
export async function linkedTransactionIds(db: IDatabase, scope: Scope): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ transaction_id: string }>(`SELECT transaction_id FROM investment_txn_links WHERE ${scopeWhere}`, scope, scope);
  return new Set(rows.map((r) => r.transaction_id));
}

export interface LedgerInvestment { txn: InvestmentTransaction; planName: string }
export async function investmentForLedger(db: IDatabase, scope: Scope, transactionId: string): Promise<LedgerInvestment | null> {
  const txn = await db.getFirstAsync<InvestmentTransaction>(`${SELECT_TXN} WHERE l.transaction_id = ? AND t.deleted_at IS NULL AND (t.user_id = ? OR (t.user_id IS NULL AND ? IS NULL))`, transactionId, scope, scope);
  if (!txn) return null;
  const plan = await db.getFirstAsync<{ name: string }>('SELECT name FROM investment_plans WHERE id = ?', txn.plan_id);
  return { txn, planName: plan?.name ?? 'Deleted plan' };
}

// ───────────────────────── totals (pure) ─────────────────────────

export interface InvestTotals {
  /** Settled contributions (completed or confirmed). */
  contributedPaise: number;
  contributionCount: number;
  /** Contributions still pending: shown apart, never added to the total. */
  pendingPaise: number;
  pendingCount: number;
  redeemedPaise: number;
  redemptionCount: number;
  dividendPaise: number;
  feePaise: number;
  adjustmentPaise: number;
  /** Realized gain (+) or loss (-): only from what the person stated. null when any redemption has no stated cost. */
  realizedPaise: number | null;
  /** Redemptions whose cost is unknown, so the realized result cannot be worked out. */
  redemptionsWithoutCost: number;
  /** Money still invested at cost: contributions + adjustments - redeemed cost. null when a redemption's cost is unknown. */
  investedAtCostPaise: number | null;
}

export function summarizeTxns(txns: readonly Pick<InvestmentTransaction, 'kind' | 'amount_paise' | 'status' | 'cost_basis_paise'>[]): InvestTotals {
  const t: InvestTotals = {
    contributedPaise: 0, contributionCount: 0, pendingPaise: 0, pendingCount: 0, redeemedPaise: 0, redemptionCount: 0,
    dividendPaise: 0, feePaise: 0, adjustmentPaise: 0, realizedPaise: 0, redemptionsWithoutCost: 0, investedAtCostPaise: 0,
  };
  let redeemedCost = 0; let statedRealized = 0;
  for (const x of txns) {
    if (x.status === 'pending') { if (x.kind === 'contribution') { t.pendingPaise += x.amount_paise; t.pendingCount += 1; } continue; }
    if (!SETTLED.includes(x.status)) continue;
    switch (x.kind) {
      case 'contribution': t.contributedPaise += x.amount_paise; t.contributionCount += 1; break;
      case 'redemption':
        t.redeemedPaise += x.amount_paise; t.redemptionCount += 1;
        if (x.cost_basis_paise === null || x.cost_basis_paise === undefined) t.redemptionsWithoutCost += 1;
        else redeemedCost += x.cost_basis_paise;
        break;
      case 'dividend': t.dividendPaise += x.amount_paise; break;
      case 'fee': t.feePaise += x.amount_paise; break;
      case 'adjustment': t.adjustmentPaise += x.amount_paise; break;
      case 'realized_gain': statedRealized += x.amount_paise; break;
      case 'realized_loss': statedRealized -= x.amount_paise; break;
    }
  }
  if (t.redemptionsWithoutCost > 0) { t.realizedPaise = null; t.investedAtCostPaise = null; }
  else {
    // Gain or loss on what was redeemed (proceeds - cost), plus any gain or loss the person entered directly.
    t.realizedPaise = (t.redeemedPaise - redeemedCost) + statedRealized;
    t.investedAtCostPaise = t.contributedPaise + t.adjustmentPaise - redeemedCost;
  }
  return t;
}

export type DateStatus = 'done' | 'pending' | 'failed' | 'cancelled' | 'not_recorded' | 'upcoming';
export const DATE_STATUS_LABELS: Record<DateStatus, string> = {
  done: 'Recorded', pending: 'Pending', failed: 'Failed', cancelled: 'Cancelled', not_recorded: 'Not recorded', upcoming: 'Upcoming',
};

/**
 * Each plan date between from and to with what is known about it. A past date with no contribution is "not recorded",
 * never "missed": Velnora cannot know whether the platform took the money.
 */
export function planDateStatuses(plan: InvestmentPlan, pauses: readonly PausePeriod[], txns: readonly Pick<InvestmentTransaction, 'plan_id' | 'kind' | 'scheduled_date' | 'status'>[],
  from: Ymd, to: Ymd, today: Ymd): { date: Ymd; status: DateStatus }[] {
  const byDate = new Map<Ymd, InvestTxnStatus>();
  const rank: Record<InvestTxnStatus, number> = { completed: 4, confirmed: 4, pending: 3, failed: 2, cancelled: 1 };
  for (const x of txns) {
    if (x.plan_id !== plan.id || x.kind !== 'contribution' || !x.scheduled_date) continue;
    const prev = byDate.get(x.scheduled_date);
    if (!prev || rank[x.status] > rank[prev]) byDate.set(x.scheduled_date, x.status);
  }
  return occurrencesBetween(plan, from, to, pauses).map((date) => {
    const s = byDate.get(date);
    const status: DateStatus = s === 'completed' || s === 'confirmed' ? 'done' : s ?? (date > today ? 'upcoming' : 'not_recorded');
    return { date, status };
  });
}

// ───────────────────────── writes ─────────────────────────

async function checkPlan(db: IDatabase, scope: Scope, planId: string): Promise<InvestmentPlan> {
  const plan = await db.getFirstAsync<InvestmentPlan>(`SELECT * FROM investment_plans WHERE id = ? AND deleted_at IS NULL AND ${scopeWhere}`, planId, scope, scope);
  if (!plan) throw new InvestTxnError('That plan no longer exists.');
  return plan;
}

async function checkAccount(db: IDatabase, scope: Scope, accountId: string | null): Promise<void> {
  if (!accountId) return;
  const a = await db.getFirstAsync<{ id: string }>(`SELECT id FROM account_profiles WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`, accountId, scope, scope);
  if (!a) throw new InvestTxnError('That bank account no longer exists. Choose another one.');
}

async function checkScheduleFree(db: IDatabase, planId: string, scheduled: Ymd | null, status: InvestTxnStatus, exceptId: string | null): Promise<void> {
  if (!scheduled || !['pending', 'completed', 'confirmed'].includes(status)) return;
  const other = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM investment_transactions WHERE plan_id = ? AND scheduled_date = ? AND deleted_at IS NULL AND status IN ('pending', 'completed', 'confirmed') AND id != ?`,
    planId, scheduled, exceptId ?? '',
  );
  if (other) throw new InvestTxnError('A contribution is already recorded for this plan date. Edit that one instead.');
}

async function insertTxn(db: IDatabase, scope: Scope, plan: InvestmentPlan, f: ValidTxn, source: InvestTxnSource, nowIso: string): Promise<string> {
  const id = generateUUID();
  await db.runAsync(
    `INSERT INTO investment_transactions (id, user_id, plan_id, kind, amount_paise, occurred_at, occurred_date, scheduled_date, account_id, platform, platform_name,
       status, source, cost_basis_paise, external_ref, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, scope, plan.id, f.kind, f.amount_paise, f.occurred_at, f.occurred_date, f.scheduled_date, f.account_id, plan.platform, plan.platform_name,
    f.status, source, f.cost_basis_paise, f.external_ref, f.notes, nowIso, nowIso,
  );
  return id;
}

/** Records an investment transaction entered by hand. */
export async function recordInvestmentTxn(db: IDatabase, scope: Scope, input: InvestTxnInput, now = new Date()): Promise<InvestmentTransaction> {
  const f = validateTxnInput(input, now);
  const id = await inTransaction(db, async () => {
    const plan = await checkPlan(db, scope, input.plan_id);
    await checkAccount(db, scope, f.account_id);
    await checkScheduleFree(db, plan.id, f.scheduled_date, f.status, null);
    return insertTxn(db, scope, plan, f, 'manual', now.toISOString());
  });
  notify(scope);
  return (await getInvestmentTxn(db, scope, id))!;
}

/**
 * Corrects a transaction. One recorded from a bank payment keeps that payment's amount, date and kind (the bank saw it):
 * remove the link first to change those.
 */
export async function updateInvestmentTxn(db: IDatabase, scope: Scope, id: string, input: Omit<InvestTxnInput, 'plan_id'>, now = new Date()): Promise<InvestmentTransaction> {
  await inTransaction(db, async () => {
    const current = await getInvestmentTxn(db, scope, id);
    if (!current) throw new InvestTxnError('That transaction no longer exists.');
    const f = validateTxnInput({ ...input, plan_id: current.plan_id }, now);
    if (current.transaction_id && (f.kind !== current.kind || f.amount_paise !== current.amount_paise || f.occurred_at !== current.occurred_at)) {
      throw new InvestTxnError('This was recorded from a bank payment, so its amount, date and kind follow that payment.');
    }
    if (current.transaction_id && !['completed', 'confirmed'].includes(f.status)) {
      throw new InvestTxnError('The bank shows this payment went through. Remove it from investments instead.');
    }
    await checkAccount(db, scope, f.account_id);
    await checkScheduleFree(db, current.plan_id, f.scheduled_date, f.status, id);
    await db.runAsync(
      `UPDATE investment_transactions SET kind = ?, amount_paise = ?, occurred_at = ?, occurred_date = ?, scheduled_date = ?, account_id = ?, status = ?,
         cost_basis_paise = ?, external_ref = ?, notes = ?, updated_at = ? WHERE id = ?`,
      f.kind, f.amount_paise, f.occurred_at, f.occurred_date, f.scheduled_date, f.account_id, f.status, f.cost_basis_paise, f.external_ref, f.notes, now.toISOString(), id,
    );
  });
  notify(scope);
  return (await getInvestmentTxn(db, scope, id))!;
}

/**
 * Removes it from the investment history. If it was recorded from a bank payment, that payment counts as ordinary
 * spending (or income) again: the caller says so on screen.
 */
export async function deleteInvestmentTxn(db: IDatabase, scope: Scope, id: string, now = new Date()): Promise<void> {
  await inTransaction(db, async () => {
    const current = await getInvestmentTxn(db, scope, id);
    if (!current) throw new InvestTxnError('That transaction no longer exists.');
    await db.runAsync('DELETE FROM investment_txn_links WHERE investment_txn_id = ?', id);
    await db.runAsync('UPDATE investment_transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', now.toISOString(), now.toISOString(), id);
  });
  notify(scope);
}

// ───────────────────────── from a bank payment ─────────────────────────

type LedgerRow = Pick<TransactionEntity, 'id' | 'user_id' | 'direction' | 'txn_kind' | 'amount_paise' | 'transaction_date' | 'possible_duplicate_of' | 'deleted_at' | 'source' | 'capture_source' | 'bank_name' | 'account_last4'>;

/** Why a bank payment cannot be recorded as an investment, or null when it can. */
export function ledgerIneligibility(t: Pick<LedgerRow, 'direction' | 'txn_kind' | 'possible_duplicate_of' | 'deleted_at'>, split: boolean): string | null {
  if (t.deleted_at) return 'This transaction was deleted.';
  if (t.possible_duplicate_of) return 'Resolve the possible duplicate first.';
  const kind = t.txn_kind ?? 'payment';
  if (kind === 'transfer') return 'An own transfer stays between your bank accounts.';
  if (kind === 'refund' || kind === 'reversal') return 'A refund or reversal is money back, not a redemption.';
  if (t.direction === 'expense' && kind === 'cash_withdrawal') return 'A cash withdrawal is not an investment.';
  if (split) return 'A split expense cannot also be an investment. Remove the split first.';
  return null;
}

const sourceOf = (t: Pick<LedgerRow, 'source' | 'capture_source'>): InvestTxnSource =>
  t.capture_source === 'csv_import' ? 'statement' : t.source === 'sms' || t.capture_source === 'sms' ? 'sms' : 'manual';

export async function loadLedger(db: IDatabase, scope: Scope, transactionId: string): Promise<LedgerRow> {
  const t = await db.getFirstAsync<LedgerRow>(`SELECT * FROM transactions WHERE id = ? AND ${scopeWhere}`, transactionId, scope, scope);
  if (!t) throw new InvestTxnError('That transaction no longer exists.');
  return t;
}

export async function isSplit(db: IDatabase, transactionId: string): Promise<boolean> {
  return !!(await db.getFirstAsync('SELECT 1 AS x FROM split_expenses WHERE transaction_id = ? AND deleted_at IS NULL', transactionId));
}

async function accountFor(db: IDatabase, scope: Scope, t: LedgerRow): Promise<string | null> {
  if (!t.account_last4) return null;
  const a = await db.getFirstAsync<AccountProfile>(
    `SELECT * FROM account_profiles WHERE COALESCE(bank_name, '') = ? AND COALESCE(last4, '') = ? AND merged_into IS NULL AND ${scopeWhere}`,
    t.bank_name ?? '', t.account_last4, scope, scope,
  );
  return a?.id ?? null;
}

/**
 * Entries already recorded by hand that this payment may be (same kind, same amount, within 3 days, not yet linked),
 * so the person can attach the payment to it instead of creating a second one.
 */
export async function matchingEntries(db: IDatabase, scope: Scope, transactionId: string): Promise<InvestmentTransaction[]> {
  const t = await loadLedger(db, scope, transactionId);
  const kind: InvestTxnKind = t.direction === 'expense' ? 'contribution' : 'redemption';
  const day = 86_400_000;
  const at = new Date(t.transaction_date).getTime();
  return db.getAllAsync<InvestmentTransaction>(
    `${SELECT_TXN} WHERE l.transaction_id IS NULL AND t.deleted_at IS NULL AND (t.user_id = ? OR (t.user_id IS NULL AND ? IS NULL))
       AND t.kind = ? AND t.amount_paise = ? AND t.status IN ('pending', 'completed', 'confirmed') AND t.occurred_at >= ? AND t.occurred_at <= ?
       AND t.plan_id IN (SELECT id FROM investment_plans WHERE deleted_at IS NULL)
     ORDER BY t.occurred_at DESC`,
    scope, scope, kind, t.amount_paise, new Date(at - 3 * day).toISOString(), new Date(at + 3 * day).toISOString(),
  );
}

export interface FromLedgerInput {
  planId: string;
  /** Attach to this entry recorded by hand instead of creating a new one (see matchingEntries). */
  attachTo?: string | null;
  /** Contributions: the plan date this payment was for. */
  scheduledDate?: Ymd | null;
  /** Redemptions: what the redeemed units cost, if known. */
  costBasisPaise?: number | null;
  notes?: string | null;
}

/**
 * The person confirms this bank debit (credit) was a contribution to (redemption from) a plan. One database transaction:
 * the investment entry and the link, so the payment never counts twice.
 */
export async function recordFromLedger(db: IDatabase, scope: Scope, transactionId: string, input: FromLedgerInput, now = new Date()): Promise<InvestmentTransaction> {
  const id = await inTransaction(db, async () => {
    const t = await loadLedger(db, scope, transactionId);
    const why = ledgerIneligibility(t, await isSplit(db, transactionId));
    if (why) throw new InvestTxnError(why);
    if (await db.getFirstAsync('SELECT 1 AS x FROM investment_txn_links WHERE transaction_id = ?', transactionId)) {
      throw new InvestTxnError('This payment is already recorded as an investment.');
    }
    const plan = await checkPlan(db, scope, input.planId);
    const kind: InvestTxnKind = t.direction === 'expense' ? 'contribution' : 'redemption';
    const nowIso = now.toISOString();
    if (input.attachTo) {
      const entry = await getInvestmentTxn(db, scope, input.attachTo);
      if (!entry || entry.transaction_id) throw new InvestTxnError('That entry is no longer available. Choose again.');
      if (entry.plan_id !== plan.id || entry.kind !== kind || entry.amount_paise !== t.amount_paise) throw new InvestTxnError('That entry does not match this payment.');
      // The bank's record wins: date and status follow the payment.
      const at = new Date(t.transaction_date);
      await db.runAsync(
        `UPDATE investment_transactions SET occurred_at = ?, occurred_date = ?, status = 'completed', account_id = COALESCE(?, account_id), updated_at = ? WHERE id = ?`,
        at.toISOString(), localYmd(at), await accountFor(db, scope, t), nowIso, entry.id,
      );
      await db.runAsync('INSERT INTO investment_txn_links (transaction_id, investment_txn_id, user_id, created_entry, created_at) VALUES (?, ?, ?, 0, ?)', transactionId, entry.id, scope, nowIso);
      return entry.id;
    }
    const f = validateTxnInput({
      plan_id: plan.id, kind, amount_paise: t.amount_paise, occurred_at: t.transaction_date, status: 'completed',
      scheduled_date: kind === 'contribution' ? input.scheduledDate ?? null : null,
      cost_basis_paise: kind === 'redemption' ? input.costBasisPaise ?? null : null,
      account_id: await accountFor(db, scope, t), notes: input.notes ?? null,
    }, new Date(Math.max(now.getTime(), new Date(t.transaction_date).getTime())));
    await checkScheduleFree(db, plan.id, f.scheduled_date, f.status, null);
    const newId = await insertTxn(db, scope, plan, f, sourceOf(t), nowIso);
    await db.runAsync('INSERT INTO investment_txn_links (transaction_id, investment_txn_id, user_id, created_entry, created_at) VALUES (?, ?, ?, 1, ?)', transactionId, newId, scope, nowIso);
    return newId;
  });
  notify(scope);
  return (await getInvestmentTxn(db, scope, id))!;
}

/**
 * Undoes recordFromLedger: the payment counts as ordinary spending (or income) again. An entry that existed before the
 * link (attached) is kept as entered by hand; one created from the payment is removed with the link.
 */
export async function unlinkLedger(db: IDatabase, scope: Scope, transactionId: string, now = new Date()): Promise<void> {
  await inTransaction(db, async () => {
    const link = await db.getFirstAsync<{ investment_txn_id: string; created_entry: number }>(`SELECT investment_txn_id, created_entry FROM investment_txn_links WHERE transaction_id = ? AND ${scopeWhere}`, transactionId, scope, scope);
    if (!link) return;
    await db.runAsync('DELETE FROM investment_txn_links WHERE transaction_id = ?', transactionId);
    if (link.created_entry) await db.runAsync('UPDATE investment_transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', now.toISOString(), now.toISOString(), link.investment_txn_id);
  });
  notify(scope);
}

// ───────────────────────── keeping links true to the bank record ─────────────────────────

export interface ReconcileResult { updated: number; unlinked: number }

/**
 * A linked entry follows its bank payment (the bank's record wins). Run before showing investment data:
 * - the payment's amount or date changed: the entry takes the new amount and date;
 * - the payment was deleted, marked a duplicate, or turned into something that cannot be an investment (an own
 *   transfer, a refund, a cash withdrawal, the other direction): the link is removed. An entry created from the payment
 *   goes with it; one typed by hand earlier stays, as typed.
 * Idempotent; one database transaction.
 */
export async function reconcileLinkedEntries(db: IDatabase, scope: Scope, now = new Date()): Promise<ReconcileResult> {
  const rows = await db.getAllAsync<{
    transaction_id: string; investment_txn_id: string; created_entry: number; kind: InvestTxnKind; amount_paise: number; occurred_at: string;
    t_amount: number | null; t_date: string | null; t_direction: string | null; t_kind: string | null; t_dup: string | null; t_deleted: string | null; t_exists: number | null;
  }>(
    `SELECT l.transaction_id, l.investment_txn_id, l.created_entry, e.kind, e.amount_paise, e.occurred_at,
            t.amount_paise AS t_amount, t.transaction_date AS t_date, t.direction AS t_direction, t.txn_kind AS t_kind,
            t.possible_duplicate_of AS t_dup, t.deleted_at AS t_deleted, CASE WHEN t.id IS NULL THEN 0 ELSE 1 END AS t_exists
       FROM investment_txn_links l
       JOIN investment_transactions e ON e.id = l.investment_txn_id
       LEFT JOIN transactions t ON t.id = l.transaction_id
      WHERE e.deleted_at IS NULL AND (l.user_id = ? OR (l.user_id IS NULL AND ? IS NULL))`,
    scope, scope,
  );
  const result: ReconcileResult = { updated: 0, unlinked: 0 };
  const work: (() => Promise<void>)[] = [];
  const nowIso = now.toISOString();
  for (const r of rows) {
    const expected: InvestTxnKind | null = r.t_direction === 'expense' ? 'contribution' : r.t_direction === 'income' ? 'redemption' : null;
    const broken = !r.t_exists || !!r.t_deleted || !!r.t_dup || expected !== r.kind
      || !!ledgerIneligibility({ direction: r.t_direction as 'expense', txn_kind: (r.t_kind ?? undefined) as never, possible_duplicate_of: r.t_dup, deleted_at: r.t_deleted }, false);
    if (broken) {
      work.push(async () => {
        await db.runAsync('DELETE FROM investment_txn_links WHERE transaction_id = ?', r.transaction_id);
        if (r.created_entry) await db.runAsync('UPDATE investment_transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', nowIso, nowIso, r.investment_txn_id);
      });
      result.unlinked += 1;
      continue;
    }
    const at = new Date(r.t_date!);
    if (r.t_amount !== null && r.t_amount > 0 && !Number.isNaN(at.getTime()) && (r.t_amount !== r.amount_paise || at.toISOString() !== new Date(r.occurred_at).toISOString())) {
      work.push(async () => {
        await db.runAsync('UPDATE investment_transactions SET amount_paise = ?, occurred_at = ?, occurred_date = ?, updated_at = ? WHERE id = ?',
          r.t_amount, at.toISOString(), localYmd(at), nowIso, r.investment_txn_id);
      });
      result.updated += 1;
    }
  }
  if (!work.length) return result;
  await inTransaction(db, async () => { for (const w of work) await w(); });
  notify(scope);
  return result;
}
