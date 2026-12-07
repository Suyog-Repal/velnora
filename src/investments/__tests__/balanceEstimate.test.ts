/**
 * Estimated account balances (the person's choice, a deliberate departure from spec section 4): the last stated balance
 * moved by the payments tagged to that account since. Covers the arithmetic, what is left out, how the account list,
 * plan line and native reminder copy carry the "estimated" label, the review rule that asks which bank paid, and the
 * day-before check being on by default. All data is invented; nothing here touches a network or a server.
 */
import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import { setCustomDatabase } from '../../db/database.ts';
import { TransactionRepository } from '../../db/repositories/transactionRepository.ts';
import type { Direction, IDatabase } from '../../db/types.ts';
import { createAccount, listAccounts } from '../../services/accountService.ts';
import { balanceStatus, captureSmsBalance, currentBalance, recordBalance } from '../../services/accountBalanceService.ts';
import { evaluateCompleteness } from '../../services/transactionCompleteness.ts';
import { buildMirror } from '../alarmMirror.ts';
import { getNotifyPrefs } from '../notifyPrefs.ts';
import { createPlan, listPlanViews } from '../planService.ts';
import { balanceLineFor } from '../reminderStatus.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const at = (day: number, h = 9) => new Date(2026, 11, day, h, 0, 0);
const NOW = at(7, 12);
const INR_RULE = { symbol: '₹', groupSeparator: ',', indianGrouping: true };
(globalThis as { fetch: unknown }).fetch = async () => { throw new Error('offline (tests never reach a server)'); };

async function setup() {
  const raw = new NodeSqliteAdapter(); await runMigrations(raw); setCustomDatabase(raw);
  const db = raw as unknown as IDatabase;
  const sbi = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  const bob = await createAccount(db, 'u1', { bankKey: 'bob', last4: '5678' });
  const name = async (id: string) => (await db.getFirstAsync<{ bank_name: string }>('SELECT bank_name FROM account_profiles WHERE id = ?', id))!.bank_name;
  const sbiName = await name(sbi); const bobName = await name(bob);
  const repo = new TransactionRepository(db);
  const pay = (direction: Direction, paise: number, when: Date, bank: string | null, last4: string | null, over: Record<string, unknown> = {}) => repo.create({
    user_id: 'u1', amount: paise / 100, amount_paise: paise, direction, counterparty: 'Shop', category: direction === 'income' ? 'Other Income' : 'Food',
    transaction_date: when.toISOString(), source: 'manual', bank_name: bank, account_last4: last4, ...over,
  } as never);
  return { db, sbi, bob, sbiName, bobName, repo, pay };
}

await test('the estimate is the stated balance plus money in and minus money out tagged to that account since', async () => {
  const { db, sbi, sbiName, bobName, pay } = await setup();
  await recordBalance(db, 'u1', sbi, 100_000, { capturedAt: at(3).toISOString(), now: NOW });
  await pay('expense', 5_000, at(2), sbiName, '1234');          // before the stated balance: already in it
  await pay('expense', 20_000, at(4), sbiName, '1234');
  await pay('income', 7_500, at(6), sbiName, '1234');
  await pay('expense', 90_000, at(5), bobName, '5678');          // another bank
  await pay('expense', 1_000, at(5), null, null);                // cash: no bank
  const b = (await currentBalance(db, 'u1', sbi, NOW))!;
  assert.equal(b.amount_paise, 100_000 - 20_000 + 7_500);
  assert.equal(b.estimated, true); assert.equal(b.changes, 2); assert.equal(b.stated_paise, 100_000);
  assert.equal(b.captured_at, at(6).toISOString(), 'a newer tagged payment keeps the estimate current');
  assert.equal(balanceStatus(b, NOW).badge, 'Estimated');
  assert.match(balanceStatus(b, NOW).detail, /Entered by you, then 2 payments/);
});

await test('deleted rows and open possible duplicates are left out; a newly stated balance replaces the estimate', async () => {
  const { db, sbi, sbiName, pay, repo } = await setup();
  await recordBalance(db, 'u1', sbi, 50_000, { capturedAt: at(3).toISOString(), now: NOW });
  const gone = await pay('expense', 10_000, at(4), sbiName, '1234');
  await repo.delete(gone.id);
  const first = await pay('expense', 3_000, at(4, 10), sbiName, '1234');
  await pay('expense', 3_000, at(4, 11), sbiName, '1234', { possible_duplicate_of: first.id });
  assert.equal((await currentBalance(db, 'u1', sbi, NOW))!.amount_paise, 47_000);
  await recordBalance(db, 'u1', sbi, 61_000, { capturedAt: at(6).toISOString(), now: NOW });
  const fresh = (await currentBalance(db, 'u1', sbi, NOW))!;
  assert.equal(fresh.amount_paise, 61_000); assert.equal(fresh.estimated, false); assert.equal(balanceStatus(fresh, NOW).badge, 'Current');
});

await test('an SMS-stated balance does not count its own payment twice', async () => {
  const { db, sbi, sbiName, pay } = await setup();
  const own = await pay('expense', 2_000, at(5), sbiName, '1234');
  await captureSmsBalance(db, 'u1', { balance: 480, balanceConfident: true, accountRefKind: 'account', accountLast4: '1234', bankName: sbiName, transactionDate: at(5).toISOString() },
    { bankName: sbiName, last4: '1234' }, own.id, NOW);
  await pay('expense', 3_000, at(5, 10), sbiName, '1234');
  const b = (await currentBalance(db, 'u1', sbi, NOW))!;
  assert.equal(b.amount_paise, 48_000 - 3_000);
  assert.equal(b.changes, 1);
});

await test('no stated balance means no estimate, whatever was paid', async () => {
  const { db, sbi, sbiName, pay } = await setup();
  await pay('expense', 2_000, at(5), sbiName, '1234');
  assert.equal(await currentBalance(db, 'u1', sbi, NOW), null);
});

await test('the account list, the plan line and the native reminder copy all carry the estimate and its label', async () => {
  const { db, sbi, sbiName, pay } = await setup();
  await recordBalance(db, 'u1', sbi, 3_000, { capturedAt: at(6).toISOString(), now: NOW });
  await pay('expense', 2_000, at(7, 10), sbiName, '1234');
  const listed = (await listAccounts(db, 'u1', NOW)).find((a) => a.id === sbi)!;
  assert.equal(listed.balance?.amount_paise, 1_000); assert.equal(listed.balance?.estimated, true);

  await createPlan(db, 'u1', { name: 'Daily SIP', investment_type: 'mutual_fund', platform: 'phonepe', amount_paise: 2_000, frequency: 'daily', start_date: '2026-12-01', reminder_time: '20:00', funding_account_id: sbi, check_mode: 'smart' }, at(1));
  const views = await listPlanViews(db, 'u1', NOW);
  const line = balanceLineFor(views[0], views, listed.balance, 48, INR_RULE, NOW)!;
  assert.equal(line.state, 'low'); assert.match(line.text, /^Estimated balance ₹10 may be too low/);

  const mirror = await buildMirror(db, 'u1', NOW, { code: 'INR', symbol: '₹', name: 'Indian rupee', locale: 'en-IN' } as never);
  assert.deepEqual(mirror.balances[sbi], { amountPaise: 1_000, capturedAtMs: at(7, 10).getTime(), reliable: true, estimated: true });
});

await test('an auto-detected payment with no bank is asked about once one bank account is added', () => {
  const tx = { amount_paise: 45_000, direction: 'expense', counterparty: 'Zomato', category: 'Food', transaction_date: NOW.toISOString(), account_last4: null };
  assert.deepEqual(evaluateCompleteness(tx, { confirmedAccounts: 0 }).missing, []);
  assert.deepEqual(evaluateCompleteness(tx, { confirmedAccounts: 1 }).missing, ['account']);
  assert.deepEqual(evaluateCompleteness({ ...tx, account_last4: '1234' }, { confirmedAccounts: 1 }).missing, []);
});

await test('the day-before balance check is on unless switched off', async () => {
  const { db } = await setup();
  assert.equal((await getNotifyPrefs(db)).advanceReminder, true);
});

console.log(`\n${passed} balance-estimate checks passed`);
