/**
 * Guest data import (the person confirmed "keep my guest data" on sign-in): investment data and the bank accounts it
 * uses change owner together with the transactions, like split data. Everything here is local only and is never queued.
 *
 * Runs inside importGuestData's database transaction (no write lock here: the caller holds it).
 *
 * Bank accounts: a guest account that the person already has in the account (same bank and suffix) is merged into that
 * one: its balances, plans and entries point at the account's copy. Any other guest account simply becomes theirs.
 */
import type { IDatabase } from '../db/types.ts';

export async function claimGuestInvestmentData(db: IDatabase, userId: string, skippedTransactions: Map<string, string>, now = new Date().toISOString()): Promise<{ plans: number; accounts: number }> {
  // 1. Bank accounts (and their balances).
  const guestAccounts = await db.getAllAsync<{ id: string; bank_name: string | null; last4: string | null }>(
    'SELECT id, bank_name, last4 FROM account_profiles WHERE user_id IS NULL AND merged_into IS NULL');
  let accounts = 0;
  for (const a of guestAccounts) {
    const same = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM account_profiles WHERE user_id = ? AND merged_into IS NULL AND COALESCE(bank_name, '') = ? AND COALESCE(last4, '') = ?`,
      userId, a.bank_name ?? '', a.last4 ?? '');
    if (same) {
      await db.runAsync('UPDATE OR IGNORE account_balance_snapshots SET account_id = ?, user_id = ? WHERE account_id = ?', same.id, userId, a.id);
      await db.runAsync('DELETE FROM account_balance_snapshots WHERE account_id = ?', a.id); // exact duplicates of the account's own
      await db.runAsync('UPDATE investment_plans SET funding_account_id = ? WHERE funding_account_id = ?', same.id, a.id);
      await db.runAsync('UPDATE investment_transactions SET account_id = ? WHERE account_id = ?', same.id, a.id);
      await db.runAsync('UPDATE account_profiles SET merged_into = ?, updated_at = ? WHERE id = ?', same.id, now, a.id);
    } else {
      await db.runAsync('UPDATE account_profiles SET user_id = ?, updated_at = ? WHERE id = ?', userId, now, a.id);
      await db.runAsync('UPDATE account_balance_snapshots SET user_id = ? WHERE account_id = ?', userId, a.id);
      accounts += 1;
    }
  }

  // 2. A guest payment that was not imported (the account already had it) hands its investment link to the account's
  //    copy, unless that copy is already linked; then the guest entry created from it is removed (same payment twice).
  for (const [guestTx, accountTx] of skippedTransactions) {
    const link = await db.getFirstAsync<{ investment_txn_id: string; created_entry: number }>('SELECT investment_txn_id, created_entry FROM investment_txn_links WHERE transaction_id = ?', guestTx);
    if (!link) continue;
    const taken = await db.getFirstAsync<{ x: number }>('SELECT 1 AS x FROM investment_txn_links WHERE transaction_id = ?', accountTx);
    if (taken) {
      await db.runAsync('DELETE FROM investment_txn_links WHERE transaction_id = ?', guestTx);
      if (link.created_entry) await db.runAsync('UPDATE investment_transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', now, now, link.investment_txn_id);
    } else {
      await db.runAsync('UPDATE investment_txn_links SET transaction_id = ? WHERE transaction_id = ?', accountTx, guestTx);
    }
  }

  // 3. Plans, their history, pauses, entries, links and card-bill marks.
  const plans = await db.runAsync('UPDATE investment_plans SET user_id = ?, updated_at = ? WHERE user_id IS NULL', userId, now);
  for (const table of ['investment_plan_events', 'investment_plan_pauses', 'investment_txn_links']) {
    await db.runAsync(`UPDATE ${table} SET user_id = ? WHERE user_id IS NULL`, userId);
  }
  // A card-bill mark goes with its payment: only marks on payments that now belong to the account change owner.
  await db.runAsync('UPDATE transaction_marks SET user_id = ? WHERE user_id IS NULL AND transaction_id IN (SELECT id FROM transactions WHERE user_id = ?)', userId, userId);
  await db.runAsync('UPDATE investment_transactions SET user_id = ?, updated_at = ? WHERE user_id IS NULL', userId, now);
  return { plans: plans.changes, accounts };
}

/** Guest investment plans and entries waiting to be imported (so the import offer also appears for them). */
export async function countGuestInvestmentData(db: IDatabase): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM investment_plans WHERE user_id IS NULL AND deleted_at IS NULL) + (SELECT COUNT(*) FROM investment_transactions WHERE user_id IS NULL AND deleted_at IS NULL) AS n`);
  return r?.n ?? 0;
}
