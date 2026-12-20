import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import type { IDatabase } from '../../db/types.ts';
import { amountDisplay } from '../../ui/displayModel.ts';
import { applyScheme, contrastRatio, palette, themeColors } from '../../../tokens.ts';
import { accountsTotal, createAccount, listAccounts } from '../accountService.ts';
import { cashBalance, claimGuestCashBalance, latestCashBalance, recordBalance, setCashBalance } from '../accountBalanceService.ts';
import { deleteUserLocalData } from '../localDataService.ts';

const fresh = async (): Promise<IDatabase> => { const db = new NodeSqliteAdapter(); await runMigrations(db); return db as unknown as IDatabase; };
const at = (minute: number) => new Date(Date.parse('2026-12-07T10:00:00.000Z') + minute * 60_000);
const insert = async (db: IDatabase, id: string, paise: number, minute: number, direction: 'income' | 'expense' = 'expense', bank: string | null = null, last4: string | null = null, kind = 'payment') => {
  const date = at(minute).toISOString();
  await db.runAsync(`INSERT INTO transactions (id, user_id, amount, amount_paise, direction, counterparty, category, transaction_date, source, sync_status, bank_name, account_last4, txn_kind, created_at, updated_at)
    VALUES (?, 'u1', ?, ?, ?, 'Test', 'Other Expenses', ?, 'manual', 'synced', ?, ?, ?, ?, ?)`, id, paise / 100, paise, direction, date, bank, last4, kind, date, date);
};

{
  const db = await fresh();
  const bankId = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  await recordBalance(db, 'u1', bankId, 200_000, { now: at(0) });
  await insert(db, 'before', 900, -1);
  await insert(db, 'expense', 12_525, 1);
  const before = await accountsTotal(db, 'u1', at(3));
  assert.equal((await cashBalance(db, 'u1', at(3))).balance, null, 'no cash figure before setup');
  assert.equal((await cashBalance(db, 'u1', at(3))).transactionCount, 2);
  await setCashBalance(db, 'u1', 100_000, at(0));
  await insert(db, 'income', 5_005, 2, 'income');
  assert.deepEqual([(await cashBalance(db, 'u1', at(3))).balance?.amount_paise, (await cashBalance(db, 'u1', at(3))).balance?.changes], [92_480, 2]);
  assert.equal((await cashBalance(db, 'u1', at(3))).monthSpentPaise, 13_425, 'month spending includes cash expenses before baseline, like bank cards');
  assert.deepEqual(await accountsTotal(db, 'u1', at(3)), before, 'cash setup never enters the bank total or Home balance');
  assert.equal((await listAccounts(db, 'u1', at(3))).length, 1, 'cash never enters bank logo lists');
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_queue'))!.n, 0, 'cash baseline is local only');

  await db.runAsync("UPDATE transactions SET amount_paise = 20000, amount = 200 WHERE id = 'expense'");
  assert.equal((await cashBalance(db, 'u1', at(3))).balance?.amount_paise, 85_005, 'amount edits recalculate');
  await db.runAsync("UPDATE transactions SET transaction_date = ? WHERE id = 'expense'", at(-2).toISOString());
  assert.equal((await cashBalance(db, 'u1', at(3))).balance?.amount_paise, 105_005, 'date edits recalculate');
  await db.runAsync("UPDATE transactions SET transaction_date = ?, bank_name = 'SBI', account_last4 = '1234' WHERE id = 'expense'", at(1).toISOString());
  assert.equal((await cashBalance(db, 'u1', at(3))).balance?.amount_paise, 105_005, 'moving to a bank removes the cash debit');
  await db.runAsync("UPDATE transactions SET bank_name = NULL, account_last4 = NULL WHERE id = 'expense'");
  assert.equal((await cashBalance(db, 'u1', at(3))).balance?.amount_paise, 85_005, 'moving back to cash restores it');
  await db.runAsync("UPDATE transactions SET deleted_at = ? WHERE id = 'expense'", at(3).toISOString());
  assert.equal((await cashBalance(db, 'u1', at(3))).balance?.amount_paise, 105_005, 'deletion recalculates');

  await setCashBalance(db, 'u1', 10_000, at(3));
  assert.equal((await cashBalance(db, 'u1', at(4))).balance?.amount_paise, 10_000, 'new baseline replaces the old estimate');
  await insert(db, 'transfer', 12_001, 4, 'expense', null, null, 'transfer');
  await insert(db, 'duplicate', 9_999, 4);
  await db.runAsync("UPDATE transactions SET possible_duplicate_of = 'transfer' WHERE id = 'duplicate'");
  const negative = await cashBalance(db, 'u1', at(5));
  assert.equal(negative.balance?.amount_paise, -2_001, 'own transfer moves cash by direction, like a bank');
  assert.equal(negative.balance?.changes, 1, 'possible duplicates do not move the estimate');
  assert.match(amountDisplay(negative.balance!.amount_paise, 'plain').text, /^−₹20\.01$/, 'negative estimate uses a true minus');
  assert.equal(negative.monthSpentPaise, 900, 'own transfer is excluded from spending, as for banks');
  await assert.rejects(setCashBalance(db, 'u1', -1, at(5)), /valid cash balance/);
}

for (const dark of [false, true]) {
  applyScheme(dark);
  const colors = themeColors(dark);
  assert.ok(contrastRatio(palette.incomeText, palette.successBg) >= 4.5, 'cash icon remains visible');
  assert.ok(contrastRatio(colors.muted, colors.card) >= 4.5, 'cash captions remain readable');
  assert.ok(contrastRatio(palette.report, palette.emeraldSoft) >= 4.5, 'cash action remains readable');
}

{
  const db = await fresh();
  await setCashBalance(db, null, 12_345, at(0));
  await claimGuestCashBalance(db, 'u1');
  assert.equal((await latestCashBalance(db, 'u1'))?.amount_paise, 12_345, 'guest baseline follows an explicit guest import');
  assert.equal(await latestCashBalance(db, null), null);
  await setCashBalance(db, null, 6_000, at(1));
  await claimGuestCashBalance(db, 'u1');
  assert.equal((await latestCashBalance(db, 'u1'))?.amount_paise, 12_345, 'existing account baseline wins');
  await deleteUserLocalData('u1', db);
  assert.equal(await latestCashBalance(db, 'u1'), null, 'delete local data clears only this user’s baseline');
  assert.equal((await latestCashBalance(db, null))?.amount_paise, 6_000);
}

{
  const db = await fresh();
  await setCashBalance(db, 'u1', 100_000, at(0));
  await insert(db, 'investment-payment', 15_000, 1);
  await db.runAsync("UPDATE transactions SET category = 'Investment' WHERE id = 'investment-payment'");
  await insert(db, 'card-bill-payment', 25_000, 2, 'expense', null, null, 'transfer');
  assert.equal((await cashBalance(db, 'u1', at(3))).balance?.amount_paise, 60_000, 'investment and card-bill payments leave the cash wallet');
}

console.log('cash balance tests passed');
