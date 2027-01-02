import { loadNameResolver } from '../services/merchantAliasService.ts';
import type { NamedRow } from '../services/payeeIdentity.ts';
import type { IDatabase } from '../db/types.ts';
import { generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { Scope } from '../services/categoryService.ts';
import { parseYmd } from '../services/dateUtils.ts';
import { addDays, nextOccurrence } from '../investments/schedule.ts';
import { getPauses, listPlans } from '../investments/planService.ts';
import { planDateStatuses, type InvestmentTransaction } from '../investments/txnService.ts';
import { chronological, materialize, reminderDays, validatePayment, type Occurrence, type PaymentInput, type Rule, type Snapshot } from './model.ts';

async function loadRules(db: IDatabase, scope: Scope) {
  const rules = await db.getAllAsync<Rule>('SELECT * FROM payment_schedules WHERE user_id IS ?', scope);
  const history = new Map<string, Snapshot[]>();
  if (rules.length) {
    const rows = await db.getAllAsync<Snapshot>(`SELECT o.* FROM payment_occurrences o
      JOIN payment_schedules s ON s.id=o.schedule_id WHERE s.user_id IS ?`, scope);
    for (const row of rows) {
      if (!history.has(row.schedule_id)) history.set(row.schedule_id, []);
      history.get(row.schedule_id)!.push(row);
    }
  }
  return rules.map(rule => ({ rule, saved: history.get(rule.id) ?? [] }));
}

export async function pendingReminders(db: IDatabase, scope: Scope, today: string) {
  const rules = await loadRules(db, scope);
  return reminderDays(rules.flatMap(({ rule, saved }) =>
    materialize(rule, saved, addDays(today, 400), true)), today);
}

export async function listPayments(db: IDatabase, scope: Scope, today: string, activeAccounts: Set<string>) {
  const end = addDays(today, 29);
  const rows = (await loadRules(db, scope)).flatMap(({ rule, saved }) =>
    materialize(rule, saved, end, true));
  const plans = (await listPlans(db, scope)).filter(p => p.status === 'active' && p.investment_type === 'mutual_fund'
    && p.funding_account_id && activeAccounts.has(p.funding_account_id) && p.amount_paise > 0 && parseYmd(p.start_date)
    && (p.frequency === 'daily' || (p.frequency === 'weekly' && p.weekday !== null && p.weekday >= 0 && p.weekday <= 6)
      || (p.frequency === 'monthly' && p.day_of_month && p.day_of_month >= 1 && p.day_of_month <= 31)));
  if (plans.length) {
    const entries = await db.getAllAsync<Pick<InvestmentTransaction, 'plan_id' | 'kind' | 'scheduled_date' | 'status'>>(
      `SELECT plan_id,kind,scheduled_date,status FROM investment_transactions
       WHERE user_id IS ? AND deleted_at IS NULL AND kind='contribution' AND scheduled_date >= ?`, scope, today);
    for (const plan of plans) {
      const pauses = await getPauses(db, scope, plan.id);
      const until = nextOccurrence(plan, addDays(end, 1), pauses) ?? end;
      for (const { date, status } of planDateStatuses(plan, pauses, entries, today, until, today)) {
        if (status !== 'upcoming' && status !== 'not_recorded') continue;
        rows.push({
          id: 'sip:' + plan.id + ':' + date, schedule_id: plan.id, ordinal: 0, revision: 0, historical: false,
          sip: true, due: date, name: plan.name, amount: plan.amount_paise, account_id: plan.funding_account_id,
          monthly: plan.frequency === 'monthly', category: 'Investment', remind: false, transaction_id: null, paid_at: null,
        });
      }
    }
  }
  return rows.sort(chronological);
}

async function write<T>(db: IDatabase, task: () => Promise<T>) {
  return withWriteLock(async () => {
    await db.execAsync('BEGIN TRANSACTION');
    try {
      const result = await task();
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  });
}

async function current(db: IDatabase, scope: Scope, item: Occurrence) {
  const rule = await db.getFirstAsync<Rule>('SELECT * FROM payment_schedules WHERE id=? AND user_id IS ?', item.schedule_id, scope);
  if (!rule || item.sip || rule.revision !== item.revision) throw new Error('Schedule changed. Reopen the payment.');
  const saved = await db.getAllAsync<Snapshot>('SELECT * FROM payment_occurrences WHERE schedule_id=?', rule.id);
  const rows = materialize(rule, saved, item.due, true);
  const row = rows.find(p => p.id === item.id);
  if (!row || row.paid_at || row.account_id !== item.account_id) throw new Error('This payment is no longer open.');
  return { row, rule, rows, saved };
}

async function snapshot(db: IDatabase, row: Occurrence, paid: string | null, tx: string | null) {
  await db.runAsync(`INSERT INTO payment_occurrences
    (schedule_id,ordinal,name,amount,due,account_id,category,monthly,remind,paid_at,transaction_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(schedule_id,ordinal) DO UPDATE SET name=excluded.name, amount=excluded.amount,
    due=excluded.due,account_id=excluded.account_id,category=excluded.category,remind=excluded.remind,
    paid_at=excluded.paid_at,transaction_id=excluded.transaction_id`,
    row.schedule_id, row.ordinal, row.name, row.amount, row.due, row.account_id, row.category,
    Number(row.monthly), Number(row.remind), paid, tx);
}

export function savePayment(db: IDatabase, scope: Scope, input: PaymentInput, editing?: Occurrence) {
  return write(db, async () => {
    const error = validatePayment(input);
    if (error) throw new Error(error);
    if (input.account_id !== null && !await db.getFirstAsync(
      'SELECT id FROM account_profiles WHERE id=? AND user_id IS ? AND archived_at IS NULL AND merged_into IS NULL',
      input.account_id, scope)) throw new Error('Choose an available account.');
    const name = input.name.trim();
    const fields = [name, input.amount, input.due, input.account_id, input.category, Number(input.monthly), Number(input.remind)];
    const day = parseYmd(input.due)!.day;
    if (!editing) {
      const id = generateUUID();
      await db.runAsync(`INSERT INTO payment_schedules (id,user_id,name,amount,due,account_id,category,monthly,remind,anchor)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, id, scope, ...fields, day);
      return id;
    }
    const { rule, row, rows, saved } = await current(db, scope, editing);
    if (rows.some(p => p.ordinal < row.ordinal && p.due >= input.due))
      throw new Error('Choose a date after the previous payment.');
    if (row.historical) {
      if (rows.some(p => p.ordinal > row.ordinal && p.due <= input.due))
        throw new Error('Choose a date before the next payment.');
      await snapshot(db, { ...row, ...input, name, monthly: row.monthly }, null, null);
      await db.runAsync('UPDATE payment_schedules SET revision=revision+1 WHERE id=?', rule.id);
    } else {
      // Freeze earlier unpaid dues too. A later rule must never rewrite them.
      const frozen = new Set(saved.map(s => s.ordinal));
      for (const p of rows) {
        if (p.ordinal < row.ordinal && !frozen.has(p.ordinal)) await snapshot(db, p, null, null);
      }
      const anchor = row.due === input.due && rule.monthly ? rule.anchor : day;
      await db.runAsync(`UPDATE payment_schedules SET name=?,amount=?,due=?,account_id=?,category=?,monthly=?,remind=?,
        anchor=?,first_index=?,revision=revision+1 WHERE id=?`, ...fields, anchor, row.ordinal, rule.id);
    }
    return rule.id;
  });
}

export type Debit = { id: string; counterparty: string; transaction_date: string; bank_name: string | null; account_last4: string | null };

export async function matchingDebits(db: IDatabase, scope: Scope, row: Occurrence) {
  // No automatic match by merchant or amount. The user confirms the exact ledger entry.
  const rows = await db.getAllAsync<Debit & NamedRow>(`SELECT t.id,t.counterparty,t.original_counterparty,t.payee_vpa,t.transaction_date,t.bank_name,t.account_last4
    FROM transactions t WHERE t.user_id IS ? AND t.direction='expense' AND t.amount_paise=?
    AND t.deleted_at IS NULL AND t.possible_duplicate_of IS NULL
    AND NOT EXISTS (SELECT 1 FROM payment_occurrences o WHERE o.transaction_id=t.id)
    AND NOT EXISTS (SELECT 1 FROM investment_txn_links l WHERE l.transaction_id=t.id)
    AND (? IS NULL OR EXISTS (SELECT 1 FROM account_profiles a WHERE a.id=? AND a.user_id IS t.user_id
      AND COALESCE(a.bank_name,'')=COALESCE(t.bank_name,'') AND COALESCE(a.last4,'')=COALESCE(t.account_last4,'')))
    ORDER BY t.transaction_date DESC`, scope, row.amount, row.account_id, row.account_id);
  const names = await loadNameResolver(db, scope);
  return rows.map((r): Debit => names.show(r));
}

export function markPaid(db: IDatabase, scope: Scope, item: Occurrence, tx: string | null, now = new Date()) {
  return write(db, async () => {
    const { row } = await current(db, scope, item);
    if (tx !== null && !(await matchingDebits(db, scope, row)).some(t => t.id === tx))
      throw new Error('That debit is unavailable or already linked.');
    await snapshot(db, row, now.toISOString(), tx);
    await db.runAsync('UPDATE payment_schedules SET revision=revision+1 WHERE id=?', row.schedule_id);
  });
}
