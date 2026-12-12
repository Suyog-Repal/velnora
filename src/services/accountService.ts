import { generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { TransactionRepository } from '../db/repositories/transactionRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { IDatabase } from '../db/types.ts';
import type { Scope } from './categoryService.ts';
import { bankByKey, resolveBankKey, type BankKey } from './bankRegistry.ts';
import { currentBalance, notifyAccountDataChanged, type BalanceView } from './accountBalanceService.ts';
import { SQL_COUNTS_AS_EXPENSE } from './ledgerRules.ts';

/**
 * Accounts discovered from what messages actually state; no bank connection, and only a suffix is ever stored.
 * A profile exists only when a suffix is known. A bank without a suffix stays on the transaction alone (exact account
 * unknown), and a payment app is recorded as a payment app, never as a bank account.
 */
export interface AccountProfile {
  id: string; user_id: string | null; bank_name: string | null; last4: string | null; label: string | null;
  status: 'suggested' | 'confirmed'; merged_into: string | null; created_at: string; updated_at: string;
  /** Bank registry key chosen for this account (logo and name); null = resolve from bank_name, or a custom bank. */
  bank_key?: string | null;
  /** Hidden from pickers; history and balances stay. */
  archived_at?: string | null;
}
export interface AccountView extends AccountProfile { transactionCount: number; monthSpentPaise: number; balance: BalanceView | null }

/** What to call an account on screen: its nickname, else "Bank ··1234". */
export function accountLabel(a: Pick<AccountProfile, 'label' | 'bank_name' | 'last4'>): string {
  return a.label?.trim() || `${a.bank_name ?? 'Unknown bank'}${a.last4 ? ` ··${a.last4}` : ''}`;
}

const scopeWhere = '(user_id = ? OR (user_id IS NULL AND ? IS NULL))';

async function findProfile(db: IDatabase, scope: Scope, bank: string | null, last4: string | null): Promise<AccountProfile | null> {
  return db.getFirstAsync<AccountProfile>(
    `SELECT * FROM account_profiles WHERE ${scopeWhere} AND COALESCE(bank_name, '') = ? AND COALESCE(last4, '') = ? ORDER BY merged_into IS NULL DESC LIMIT 1`,
    scope, scope, bank ?? '', last4 ?? '',
  );
}

/** Returns the identity to stamp on the transaction, following any merge the person already made. */
export async function recordAccountEvidence(db: IDatabase, scope: Scope, bankName: string | null, last4: string | null): Promise<{ bankName: string | null; last4: string | null }> {
  if (!last4) return { bankName, last4: null };
  return withWriteLock(async () => {
    let profile = await findProfile(db, scope, bankName, last4);
    for (let hops = 0; profile?.merged_into && hops < 5; hops += 1) {
      profile = await db.getFirstAsync<AccountProfile>('SELECT * FROM account_profiles WHERE id = ?', profile.merged_into);
    }
    if (profile) return { bankName: profile.bank_name, last4: profile.last4 };
    const now = new Date().toISOString();
    await db.runAsync(
      `INSERT OR IGNORE INTO account_profiles (id, user_id, bank_name, last4, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'suggested', ?, ?)`,
      generateUUID(), scope, bankName, last4, now, now,
    );
    return { bankName, last4 };
  });
}

export async function listAccounts(db: IDatabase, scope: Scope, now = new Date(), opts: { includeArchived?: boolean } = {}): Promise<AccountView[]> {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  const archived = opts.includeArchived ? '' : 'AND archived_at IS NULL';
  const rows = await db.getAllAsync<AccountProfile>(`SELECT * FROM account_profiles WHERE merged_into IS NULL ${archived} AND ${scopeWhere} ORDER BY archived_at IS NOT NULL, status = 'confirmed' DESC, bank_name, last4`, scope, scope);
  const out: AccountView[] = [];
  for (const row of rows) {
    const stats = await db.getFirstAsync<{ n: number; spent: number | null }>(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN ${SQL_COUNTS_AS_EXPENSE} AND transaction_date >= ? AND transaction_date < ? THEN amount_paise ELSE 0 END) AS spent
       FROM transactions WHERE deleted_at IS NULL AND ${scopeWhere} AND COALESCE(bank_name, '') = ? AND COALESCE(account_last4, '') = ?`,
      start, end, scope, scope, row.bank_name ?? '', row.last4 ?? '',
    );
    out.push({ ...row, transactionCount: stats?.n ?? 0, monthSpentPaise: stats?.spent ?? 0, balance: await currentBalance(db, scope, row.id, now) });
  }
  return out;
}

/** The Home "Recorded balance": the sum of every active account's current balance. */
export interface AccountsTotal {
  totalPaise: number;
  /** Accounts whose balance is in the total (a balance is known and trusted). */
  counted: number;
  /** Active accounts, with or without a balance. */
  accounts: number;
  /** True when any counted balance was moved by payments since it was stated (so the total is an estimate). */
  estimated: boolean;
}

/**
 * Adds up the current balances of the active (not archived, not merged) accounts. An account with no balance, or with
 * one Velnora could not verify, is left out and not counted, so the figure never pretends to know more than it does.
 */
export async function accountsTotal(db: IDatabase, scope: Scope, now = new Date()): Promise<AccountsTotal> {
  return summarizeAccounts(await listAccounts(db, scope, now));
}

export function summarizeAccounts(list: AccountView[]): AccountsTotal {
  let totalPaise = 0; let counted = 0; let estimated = false;
  for (const a of list) {
    if (!a.balance || !a.balance.reliable) continue;
    totalPaise += a.balance.amount_paise; counted += 1; estimated = estimated || a.balance.estimated;
  }
  return { totalPaise, counted, accounts: list.length, estimated };
}

const MAX_LABEL = 40;

/**
 * Adds an account. A registry bank (chosen, or typed under a name the registry knows) is stored under the exact name
 * the SMS parser uses, so messages for it land on this account instead of creating a second one.
 */
export async function createAccount(db: IDatabase, scope: Scope, input: { bankName?: string; bankKey?: BankKey | null; last4: string | null; label?: string }): Promise<string> {
  const known = bankByKey(input.bankKey) ?? bankByKey(resolveBankKey(input.bankName));
  const registry = known && known.key !== 'generic' ? known : null;
  const bank = registry ? registry.ledgerName : (input.bankName ?? '').trim();
  const last4 = input.last4?.trim() || null;
  const label = input.label?.trim() || null;
  if (!bank || bank.length > 60) throw new Error('Enter the bank name.');
  if (last4 && !/^\d{3,4}$/.test(last4)) throw new Error('Enter only the last 3 or 4 digits.');
  if (label && label.length > MAX_LABEL) throw new Error(`Keep the nickname under ${MAX_LABEL} characters.`);
  return withWriteLock(async () => {
    const now = new Date().toISOString();
    const id = generateUUID();
    const res = await db.runAsync(
      `INSERT OR IGNORE INTO account_profiles (id, user_id, bank_name, last4, label, status, bank_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
      id, scope, bank, last4, label, registry?.key ?? null, now, now,
    );
    if (res.changes === 0) {
      const existing = await db.getFirstAsync<{ archived_at: string | null }>(
        `SELECT archived_at FROM account_profiles WHERE merged_into IS NULL AND ${scopeWhere} AND COALESCE(bank_name, '') = ? AND COALESCE(last4, '') = ?`,
        scope, scope, bank, last4 ?? '',
      );
      throw new Error(existing?.archived_at ? 'That account is archived. Restore it from the archived list.' : 'That account already exists.');
    }
    return id;
  });
}

/**
 * Changes how an account looks: its nickname and which registry bank it shows. The bank name and suffix are what match
 * it to transactions, so they never change here (to combine two accounts, merge them).
 */
export async function updateAccount(db: IDatabase, scope: Scope, id: string, change: { label?: string | null; bankKey?: BankKey | null }): Promise<void> {
  const label = change.label === undefined ? undefined : change.label?.trim() || null;
  if (label && label.length > MAX_LABEL) throw new Error(`Keep the nickname under ${MAX_LABEL} characters.`);
  if (change.bankKey && !bankByKey(change.bankKey)) throw new Error('Unknown bank.');
  const sets: string[] = []; const params: unknown[] = [];
  if (label !== undefined) { sets.push('label = ?'); params.push(label); }
  if (change.bankKey !== undefined) { sets.push('bank_key = ?'); params.push(change.bankKey === 'generic' ? null : change.bankKey); }
  if (!sets.length) return;
  const res = await withWriteLock(() => db.runAsync(
    `UPDATE account_profiles SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`,
    ...params, new Date().toISOString(), id, scope, scope,
  ));
  if (res.changes === 0) throw new Error('Account not found.');
  notifyAccountDataChanged(scope);
}

/** Hides an account from pickers (or brings it back). Its transactions, balances and plan history are untouched. */
export async function setAccountArchived(db: IDatabase, scope: Scope, id: string, archived: boolean): Promise<void> {
  const now = new Date().toISOString();
  const res = await withWriteLock(() => db.runAsync(
    `UPDATE account_profiles SET archived_at = ?, updated_at = ? WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`,
    archived ? now : null, now, id, scope, scope,
  ));
  if (res.changes === 0) throw new Error('Account not found.');
  notifyAccountDataChanged(scope);
}

/**
 * Removes an archived account for good: the profile, any profiles merged into it, and its balance history.
 * Transactions are payments that happened, so they stay (they only carry the bank name and last digits).
 * Investment records and finished plans just lose the link. An active or paused plan paid from it blocks the removal.
 * If a new bank message for this account arrives later, it shows up again as a suggested account.
 */
export async function deleteArchivedAccount(db: IDatabase, scope: Scope, id: string): Promise<void> {
  await withWriteLock(async () => {
    const a = await db.getFirstAsync<AccountProfile>(`SELECT * FROM account_profiles WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`, id, scope, scope);
    if (!a) throw new Error('Account not found.');
    if (!a.archived_at) throw new Error('Archive the account first, then remove it from the archived list.');
    const ids = [id, ...(await db.getAllAsync<{ id: string }>('SELECT id FROM account_profiles WHERE merged_into = ?', id)).map((r) => r.id)];
    const marks = ids.map(() => '?').join(', ');
    const plan = await db.getFirstAsync<{ name: string }>(
      `SELECT name FROM investment_plans WHERE funding_account_id IN (${marks}) AND deleted_at IS NULL AND status IN ('active', 'paused') LIMIT 1`, ...ids);
    if (plan) throw new Error(`The investment plan "${plan.name}" is paid from this account. Change its account or end the plan first.`);
    await db.execAsync('BEGIN TRANSACTION');
    try {
      await db.runAsync(`DELETE FROM account_balance_snapshots WHERE account_id IN (${marks})`, ...ids);
      await db.runAsync(`UPDATE investment_plans SET funding_account_id = NULL WHERE funding_account_id IN (${marks})`, ...ids);
      await db.runAsync(`UPDATE investment_transactions SET account_id = NULL WHERE account_id IN (${marks})`, ...ids);
      for (const table of ['payment_schedules', 'payment_occurrences']) {
        await db.runAsync(`UPDATE ${table} SET account_id = NULL WHERE account_id IN (${marks})`, ...ids);
      }
      await db.runAsync(`DELETE FROM account_profiles WHERE id IN (${marks})`, ...ids);
      await db.execAsync('COMMIT');
    } catch (e) {
      await db.execAsync('ROLLBACK');
      throw e;
    }
  });
  notifyAccountDataChanged(scope);
}

export async function confirmAccount(db: IDatabase, scope: Scope, id: string, label?: string | null): Promise<void> {
  await withWriteLock(() => db.runAsync(
    `UPDATE account_profiles SET status = 'confirmed', label = COALESCE(?, label), updated_at = ? WHERE id = ? AND ${scopeWhere}`,
    label?.trim() || null, new Date().toISOString(), id, scope, scope,
  ));
}

/** Moves the source profile's transactions onto the target; future messages for it follow the merge. */
export async function mergeAccounts(db: IDatabase, scope: Scope, fromId: string, intoId: string): Promise<number> {
  if (fromId === intoId) throw new Error('Choose two different accounts.');
  const load = (id: string) => db.getFirstAsync<AccountProfile>(`SELECT * FROM account_profiles WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`, id, scope, scope);
  const [from, into] = [await load(fromId), await load(intoId)];
  if (!from || !into) throw new Error('Account not found.');
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM transactions WHERE deleted_at IS NULL AND ${scopeWhere} AND COALESCE(bank_name, '') = ? AND COALESCE(account_last4, '') = ?`,
    scope, scope, from.bank_name ?? '', from.last4 ?? '',
  );
  const repo = new TransactionRepository(db); // each update is queued for sync individually
  for (const row of rows) await repo.update(row.id, { bank_name: into.bank_name, account_last4: into.last4 });
  // Balance history follows the account it belongs to, in the same step as the merge itself.
  await withWriteLock(async () => {
    await db.execAsync('BEGIN TRANSACTION');
    try {
      await db.runAsync('UPDATE OR IGNORE account_balance_snapshots SET account_id = ? WHERE account_id = ?', intoId, fromId);
      // Investment plans funded from the merged-away account keep working, funded from the surviving one.
      await db.runAsync('UPDATE investment_plans SET funding_account_id = ? WHERE funding_account_id = ?', intoId, fromId);
      await db.runAsync('UPDATE investment_transactions SET account_id = ? WHERE account_id = ?', intoId, fromId);
      for (const table of ['payment_schedules', 'payment_occurrences']) {
        await db.runAsync(`UPDATE ${table} SET account_id = ? WHERE account_id = ?`, intoId, fromId);
      }
      await db.runAsync('UPDATE account_profiles SET merged_into = ?, updated_at = ? WHERE id = ?', intoId, new Date().toISOString(), fromId);
      await db.execAsync('COMMIT');
    } catch (e) {
      await db.execAsync('ROLLBACK');
      throw e;
    }
  });
  notifyAccountDataChanged(scope);
  return rows.length;
}
