/**
 * Investments hardening (Phase 6): the cloud-sync boundary end to end, investment links surviving a server id change,
 * linked entries following their bank payment, reminders skipping dates already recorded, the guest import taking
 * investment data and accounts along, and cash flow showing investments on their own. All data is invented; nothing
 * here touches a network or a server (fetch is replaced by a function that always fails).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import { setCustomDatabase } from '../../db/database.ts';
import { TransactionRepository } from '../../db/repositories/transactionRepository.ts';
import type { Direction, IDatabase, TransactionEntity } from '../../db/types.ts';
import { createAccount, listAccounts } from '../../services/accountService.ts';
import { recordBalance } from '../../services/accountBalanceService.ts';
import { getCashFlowSummary } from '../../services/cashFlowService.ts';
import { getGuestDataSummary, importGuestData } from '../../services/guestModeService.ts';
import { isCardBillPayment, markCardBillPayment } from '../../services/cardBillService.ts';
import { buildMirror } from '../alarmMirror.ts';
import { setNotifyPref } from '../notifyPrefs.ts';
import { createPlan, listPlans, pausePlan, resumePlan, updatePlan } from '../planService.ts';
import { countGuestInvestmentData } from '../guestClaim.ts';
import {
  deleteInvestmentTxn, getInvestmentTxn, investmentForLedger, linkedTransactionIds, listInvestmentTxns, reconcileLinkedEntries, recordFromLedger, recordInvestmentTxn,
  unlinkLedger, updateInvestmentTxn,
} from '../txnService.ts';
import type { PlanInput } from '../types.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const at = (day: number, h = 9) => new Date(2026, 11, day, h, 0, 0);
const NOW = at(7, 12);
const INR = { code: 'INR', symbol: '₹', name: 'Indian rupee', locale: 'en-IN' };
(globalThis as { fetch: unknown }).fetch = async () => { throw new Error('offline (tests never reach a server)'); };

const planInput = (account: string, over: Partial<PlanInput> = {}): PlanInput => ({
  name: 'HDFC Flexi Cap', investment_type: 'mutual_fund', platform: 'phonepe', amount_paise: 2_000, frequency: 'daily',
  start_date: '2026-12-01', reminder_time: '08:00', funding_account_id: account, check_mode: 'smart', ...over,
});

async function setup(scope: string | null = 'u1') {
  const raw = new NodeSqliteAdapter(); await runMigrations(raw); setCustomDatabase(raw);
  const db = raw as unknown as IDatabase;
  const sbi = await createAccount(db, scope, { bankKey: 'sbi', last4: '1234' });
  const bankName = (await db.getFirstAsync<{ bank_name: string }>('SELECT bank_name FROM account_profiles WHERE id = ?', sbi))!.bank_name;
  const repo = new TransactionRepository(db);
  const bank = (direction: Direction, paise: number, day: number, user: string | null = scope, over: Record<string, unknown> = {}): Promise<TransactionEntity> => repo.create({
    user_id: user, amount: paise / 100, amount_paise: paise, direction, counterparty: 'PhonePe Mutual Fund', category: direction === 'income' ? 'Other Income' : 'Other Expenses',
    transaction_date: at(day).toISOString(), source: 'sms', bank_name: bankName, account_last4: '1234', ...over,
  } as never);
  return { db, sbi, bank, repo };
}
const queue = (db: IDatabase) => db.getAllAsync<{ entity_type: string; entity_id: string; payload: string }>('SELECT entity_type, entity_id, payload FROM sync_queue');

// ───────────────────────── the sync boundary ─────────────────────────

await test('a full investments journey adds nothing to the sync queue except ordinary transaction changes', async () => {
  const { db, sbi, bank } = await setup();
  const sip = await bank('expense', 2_000, 5);
  const bill = await bank('expense', 9_000, 6, 'u1', { counterparty: 'Card bill' });
  const before = await queue(db);

  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  await updatePlan(db, 'u1', plan.id, planInput(sbi, { amount_paise: 2_500 }), at(2));
  await pausePlan(db, 'u1', plan.id, at(3)); await resumePlan(db, 'u1', plan.id, at(4));
  assert.ok(await recordBalance(db, 'u1', sbi, 10_000, { capturedAt: at(5).toISOString(), now: NOW }), 'a balance was stored');
  await setNotifyPref(db, 'generalReminder', true);
  const manual = await recordInvestmentTxn(db, 'u1', { plan_id: plan.id, kind: 'contribution', amount_paise: 2_500, occurred_at: at(4).toISOString(), status: 'completed', scheduled_date: '2026-12-04' }, NOW);
  await updateInvestmentTxn(db, 'u1', manual.id, { kind: 'contribution', amount_paise: 2_500, occurred_at: at(4).toISOString(), status: 'completed', notes: 'x' }, NOW);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await reconcileLinkedEntries(db, 'u1', NOW);
  await buildMirror(db, 'u1', NOW, INR);
  await unlinkLedger(db, 'u1', sip.id, NOW); await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await deleteInvestmentTxn(db, 'u1', manual.id, NOW);
  await markCardBillPayment(db, 'u1', bill.id, NOW);

  const after = await queue(db);
  const added = after.filter((q) => !before.some((b) => b.entity_id === q.entity_id && b.payload === q.payload));
  // The only new sync work: the card-bill payment's kind change, an ordinary field of an ordinary transaction.
  assert.deepEqual(added.map((q) => [q.entity_type, q.entity_id]), [['transaction', bill.id]]);
  for (const q of after) {
    assert.equal(q.entity_type, 'transaction');
    assert.doesNotMatch(q.payload, /invest|plan_id|scheduled_date|cost_basis|created_entry|balance_snapshot|card_bill/i, 'no investment data in any payload');
  }
  // A linked payment's queued payload has exactly the fields of an unlinked one (the link lives only in a local table).
  const linkedPayload = JSON.parse(after.find((q) => q.entity_id === sip.id)!.payload) as Record<string, unknown>;
  const plainPayload = JSON.parse(after.find((q) => q.entity_id === bill.id)!.payload) as Record<string, unknown>;
  assert.deepEqual(Object.keys(linkedPayload).sort(), Object.keys(plainPayload).sort());
});

await test('every local-only table stays out of sync: no sync column, no queue trigger, no sync entity type (backend scan: plans.test.ts)', async () => {
  const { db } = await setup();
  const local = ['investment_plans', 'investment_plan_events', 'investment_plan_pauses', 'investment_transactions', 'investment_txn_links', 'transaction_marks', 'account_balance_snapshots', 'transaction_category_history'];
  for (const table of local) {
    const cols = (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);
    assert.ok(cols.length, table); assert.ok(!cols.some((c) => /sync|server_version|remote/i.test(c)), `${table} has no sync column`);
  }
  const presentationTriggers = new Set([
    'remember_investment_category', 'forget_investment_category', 'remember_card_bill_category', 'forget_card_bill_category',
    'move_investment_category', 'move_card_bill_category',
  ]);
  const triggers = await db.getAllAsync<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'");
  for (const trigger of triggers) {
    if (presentationTriggers.has(trigger.name)) {
      const body = trigger.sql.split(/\bBEGIN\b/i)[1];
      assert.match(body, /^\s*(INSERT OR IGNORE INTO|DELETE FROM) transaction_category_history\b/);
      assert.doesNotMatch(body, /sync_queue|INSERT.*INTO transactions|UPDATE transactions|DELETE FROM transactions/i);
    } else {
      for (const table of local) assert.ok(!trigger.sql.includes(table), `no unexpected trigger on ${table}`);
    }
  }
  const types = readFileSync(new URL('../../db/types.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(/export type SyncEntityType = ([^;]+);/.exec(types)![1], /invest|plan|balance|mark/i);
  for (const name of ['syncEngine.ts', 'syncApi.ts']) {
    assert.doesNotMatch(readFileSync(new URL(`../../services/${name}`, import.meta.url), 'utf8'), /investment|transaction_marks|balance_snapshot|invest_notify/i, `${name} stays unaware`);
  }
  // The notification options are local app settings: never part of any payload either.
  const meta = readFileSync(new URL('../notifyPrefs.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(meta, /sync_queue|enqueue/);
});

await test('an ordinary edit to a linked payment (as a sync pull applies one) keeps its investment link', async () => {
  const { db, sbi, bank, repo } = await setup();
  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  const sip = await bank('expense', 2_000, 5);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  // What a pull does to a known row: an ordinary field update (here the category) through the repository.
  await repo.update(sip.id, { category: 'Investments' } as never);
  assert.ok((await linkedTransactionIds(db, 'u1')).has(sip.id));
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 0);
});

// ───────────────────────── server id changes ─────────────────────────

await test('when the server gives a payment another id, its investment link and card-bill mark follow it', async () => {
  const { db, sbi, bank, repo } = await setup();
  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  const sip = await bank('expense', 2_000, 5);
  const entry = await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  const bill = await bank('expense', 9_000, 6);
  await markCardBillPayment(db, 'u1', bill.id, NOW);
  assert.equal(await repo.adoptCanonicalId(sip.id, 'server-sip'), 'rekeyed');
  assert.equal(await repo.adoptCanonicalId(bill.id, 'server-bill'), 'rekeyed');
  assert.equal((await investmentForLedger(db, 'u1', 'server-sip'))!.txn.id, entry.id);
  assert.equal(await isCardBillPayment(db, 'server-bill'), true);
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 0, 'still neither spending');
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM investment_txn_links WHERE transaction_id = ?', sip.id))!.n, 0);
});

await test('two copies of one payment merging keep one investment entry, not two', async () => {
  const { db, sbi, bank, repo } = await setup();
  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  const canonical = await bank('expense', 2_000, 5);
  const copy = await bank('expense', 2_000, 5, 'u1', { counterparty: 'PhonePe MF copy' });
  const kept = await recordFromLedger(db, 'u1', canonical.id, { planId: plan.id }, NOW);
  const dup = await recordFromLedger(db, 'u1', copy.id, { planId: plan.id }, NOW);
  assert.equal(await repo.adoptCanonicalId(copy.id, canonical.id), 'merged');
  assert.ok(await getInvestmentTxn(db, 'u1', kept.id));
  assert.equal(await getInvestmentTxn(db, 'u1', dup.id), null, 'the copy\'s entry went with it');
  assert.equal((await listInvestmentTxns(db, 'u1')).length, 1);
});

// ───────────────────────── linked entries follow the bank ─────────────────────────

await test('a linked entry takes the payment\'s edited amount and date; a deleted or changed payment drops the link', async () => {
  const { db, sbi, bank, repo } = await setup();
  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  const sip = await bank('expense', 2_000, 5);
  const e = await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  assert.deepEqual(await reconcileLinkedEntries(db, 'u1', NOW), { updated: 0, unlinked: 0 }, 'nothing to do');
  await repo.update(sip.id, { amount: 25, amount_paise: 2_500, transaction_date: at(6).toISOString() } as never);
  assert.deepEqual(await reconcileLinkedEntries(db, 'u1', NOW), { updated: 1, unlinked: 0 });
  const moved = (await getInvestmentTxn(db, 'u1', e.id))!;
  assert.equal(moved.amount_paise, 2_500); assert.equal(moved.occurred_date, '2026-12-06');

  await repo.update(sip.id, { txn_kind: 'transfer' } as never);
  assert.deepEqual(await reconcileLinkedEntries(db, 'u1', NOW), { updated: 0, unlinked: 1 });
  assert.equal(await getInvestmentTxn(db, 'u1', e.id), null, 'created from the payment: goes with the link');

  const typed = await recordInvestmentTxn(db, 'u1', { plan_id: plan.id, kind: 'contribution', amount_paise: 3_000, occurred_at: at(5).toISOString(), status: 'pending' }, NOW);
  const other = await bank('expense', 3_000, 5);
  await recordFromLedger(db, 'u1', other.id, { planId: plan.id, attachTo: typed.id }, NOW);
  await repo.delete(other.id);
  assert.deepEqual(await reconcileLinkedEntries(db, 'u1', NOW), { updated: 0, unlinked: 1 });
  assert.ok(await getInvestmentTxn(db, 'u1', typed.id), 'typed by hand: kept');
  assert.equal((await linkedTransactionIds(db, 'u1')).size, 0);
});

// ───────────────────────── reminders and recorded dates ─────────────────────────

await test('a plan date already recorded (or pending) is not checked; a failed one still is', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  const dates = async () => (await buildMirror(db, 'u1', NOW, INR)).occurrences.filter((o) => o.date <= '2026-12-10').map((o) => o.date);
  assert.deepEqual(await dates(), ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
  await recordInvestmentTxn(db, 'u1', { plan_id: plan.id, kind: 'contribution', amount_paise: 2_000, occurred_at: at(7, 7).toISOString(), status: 'completed', scheduled_date: '2026-12-07' }, NOW);
  await recordInvestmentTxn(db, 'u1', { plan_id: plan.id, kind: 'contribution', amount_paise: 2_000, occurred_at: at(9).toISOString(), status: 'pending', scheduled_date: '2026-12-09' }, NOW);
  await recordInvestmentTxn(db, 'u1', { plan_id: plan.id, kind: 'contribution', amount_paise: 2_000, occurred_at: at(6).toISOString(), status: 'failed', scheduled_date: '2026-12-08' }, NOW);
  assert.deepEqual(await dates(), ['2026-12-06', '2026-12-08', '2026-12-10']);
});

// ───────────────────────── guest import ─────────────────────────

await test('importing guest data takes plans, entries, links, marks and accounts along; nothing is queued for them', async () => {
  const { db, bank } = await setup(null);
  const guestSbi = (await listAccounts(db, null))[0].id;
  const guestBob = await createAccount(db, null, { bankKey: 'bob', last4: '5678' });
  const plan = await createPlan(db, null, planInput(guestSbi), at(1));
  await createPlan(db, null, planInput(guestBob, { name: 'Index', platform: 'groww' }), at(1));
  const sip = await bank('expense', 2_000, 5, null);
  await recordFromLedger(db, null, sip.id, { planId: plan.id }, NOW);
  const bill = await bank('expense', 9_000, 6, null);
  await markCardBillPayment(db, null, bill.id, NOW);
  // The account already has an SBI account (so the guest one merges into it).
  const accountSbi = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  assert.equal(await countGuestInvestmentData(db), 3, 'two plans and one entry wait for import');
  assert.ok((await getGuestDataSummary(db)).transactionCount > 0);

  await importGuestData('u1', db);
  const plans = await listPlans(db, 'u1');
  assert.equal(plans.length, 2);
  assert.equal(plans.find((p) => p.name === 'HDFC Flexi Cap')!.funding_account_id, accountSbi, 'merged into the account\'s SBI');
  assert.equal(plans.find((p) => p.name === 'Index')!.funding_account_id, guestBob, 'BOB had no twin: it became the account\'s');
  assert.deepEqual((await listAccounts(db, 'u1')).map((a) => a.id).sort(), [accountSbi, guestBob].sort());
  assert.equal((await listInvestmentTxns(db, 'u1')).length, 1);
  assert.equal((await investmentForLedger(db, 'u1', sip.id))!.planName, 'HDFC Flexi Cap', 'the link is visible to the account');
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 0, 'SIP and card bill: neither is spending');
  assert.equal(await countGuestInvestmentData(db), 0);
  assert.deepEqual(await listPlans(db, null), []);
  for (const q of await queue(db)) assert.doesNotMatch(q.payload, /invest|plan_id|card_bill/i);
});

await test('a guest payment the account already had hands its link to the account\'s copy', async () => {
  const { db, bank } = await setup(null);
  const guestSbi = (await listAccounts(db, null))[0].id;
  const plan = await createPlan(db, null, planInput(guestSbi), at(1));
  const ref = { reference_id: 'UTR123' };
  const guestCopy = await bank('expense', 2_000, 5, null, ref);
  await recordFromLedger(db, null, guestCopy.id, { planId: plan.id }, NOW);
  const accountCopy = await bank('expense', 2_000, 5, 'u1', ref);
  await importGuestData('u1', db);
  assert.ok((await linkedTransactionIds(db, 'u1')).has(accountCopy.id));
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 0);
});

// ───────────────────────── cash flow ─────────────────────────

await test('cash flow shows investments on their own: not in expenses, income or net, but in the recorded balance', async () => {
  const { db, sbi, bank } = await setup();
  const plan = await createPlan(db, 'u1', planInput(sbi), at(1));
  await bank('income', 100_000, 1, 'u1', { counterparty: 'Employer', category: 'Salary' });
  await bank('expense', 10_000, 2, 'u1', { counterparty: 'Grocer' });
  const sip = await bank('expense', 20_000, 5);
  const redemption = await bank('income', 5_000, 6);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await recordFromLedger(db, 'u1', redemption.id, { planId: plan.id }, NOW);
  const s = await getCashFlowSummary(db, 'u1', NOW);
  assert.equal(s.monthInvestedPaise, 20_000); assert.equal(s.monthRedeemedPaise, 5_000);
  assert.equal(s.monthExpensePaise, 10_000); assert.equal(s.monthIncomePaise, 100_000); assert.equal(s.netPaise, 90_000);
  assert.equal(s.balancePaise, 100_000 - 10_000 - 20_000 + 5_000, 'reconciles to the money that moved');
});

console.log(`\n${passed} investment hardening tests passed`);
