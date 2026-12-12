import { TRANSACTION_PRESENTATION_SQL } from '../../db/transactionPresentation.ts';
import { restorableCategory } from '../../ui/transactionPresentation.ts';
import { recordBalance } from '../../services/accountBalanceService.ts';
/**
 * Investment transactions (local only): the v14 tables, validation, recording by hand and from a bank payment, the
 * accounting rule that a linked payment is neither spending nor income anywhere (while the recorded balance still
 * follows it), totals that never guess a realized result, plan-date statuses, credit-card bill marks, privacy, merge,
 * delete and the sync boundary. All plans, banks and amounts are invented.
 */
import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { getCurrentSchemaVersion, runMigrations } from '../../db/migrations.ts';
import { MIGRATIONS } from '../../db/schema.ts';
import { TransactionRepository } from '../../db/repositories/transactionRepository.ts';
import type { Direction, IDatabase, TransactionEntity, TransactionKind } from '../../db/types.ts';
import { createAccount, listAccounts, mergeAccounts } from '../../services/accountService.ts';
import { categoryBreakdown } from '../../services/analyticsService.ts';
import { getBudgetDashboard, getBudgetProgress, saveBudget, spentPaise } from '../../services/budgetService.ts';
import { getCashFlowSummary, getLedgerHealth } from '../../services/cashFlowService.ts';
import { buildDaily, buildMonthly, buildWeekly, loadPoints, totalsOf } from '../../services/cashFlowSeries.ts';
import { loadDayBuckets } from '../../services/calendarMarks.ts';
import { getDaySummary } from '../../services/dailyCheckIn.ts';
import { buildMonthlyReport } from '../../services/monthlyReportService.ts';
import { deleteUserLocalData } from '../../services/localDataService.ts';
import { countsAsExpense, countsAsIncome, countsAsInvestmentFlow, countsAsRefund } from '../../services/ledgerRules.ts';
import { isCardBillPayment, markCardBillPayment, unmarkCardBillPayment } from '../../services/cardBillService.ts';
import { createSplitExpense } from '../../services/splitService.ts';
import { SELF } from '../../services/splitMath.ts';
import { createPlan, deletePlan, getPauses, pausePlan, resumePlan } from '../planService.ts';
import {
  InvestTxnError, deleteInvestmentTxn, getInvestmentTxn, investmentForLedger, ledgerIneligibility, linkedTransactionIds, listInvestmentTxns,
  matchingEntries, onInvestmentTxnsChanged, planDateStatuses, recordFromLedger, recordInvestmentTxn, summarizeTxns, unlinkLedger,
  updateInvestmentTxn, validateTxnInput, type InvestTxnInput,
} from '../txnService.ts';
import type { PlanInput } from '../types.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const NOW = new Date(2026, 11, 7, 12, 0, 0); // Monday 7 Dec 2026, noon local
const at = (day: number, h = 9) => new Date(2026, 11, day, h, 0, 0);
const MONTH = '2026-12';
const MONTH_RANGE = { start: new Date(2026, 11, 1).toISOString(), end: new Date(2027, 0, 1).toISOString() };

const fresh = async () => {
  const db = new NodeSqliteAdapter(); await runMigrations(db);
  (globalThis as { fetch: unknown }).fetch = async () => { throw new Error('offline'); };
  return db as unknown as IDatabase;
};
const planInput = (over: Partial<PlanInput> = {}): PlanInput => ({
  name: 'HDFC Flexi Cap', investment_type: 'mutual_fund', platform: 'phonepe', amount_paise: 50_000, frequency: 'monthly', day_of_month: 5,
  start_date: '2026-10-01', reminder_time: '08:00', funding_account_id: 'acct', check_mode: 'smart', ...over,
});

async function setup(scope: string | null = 'u1') {
  const db = await fresh();
  const sbi = await createAccount(db, scope, { bankKey: 'sbi', last4: '1234' });
  const plan = await createPlan(db, scope, planInput({ funding_account_id: sbi }), at(1));
  const bankName = (await db.getFirstAsync<{ bank_name: string }>('SELECT bank_name FROM account_profiles WHERE id = ?', sbi))!.bank_name;
  const repo = new TransactionRepository(db);
  const bank = async (direction: Direction, paise: number, day: number, over: Partial<{ counterparty: string; category: string; txn_kind: TransactionKind; user_id: string | null }> = {}): Promise<TransactionEntity> =>
    repo.create({
      user_id: scope, amount: paise / 100, amount_paise: paise, direction, counterparty: over.counterparty ?? 'PhonePe Mutual Fund',
      category: over.category ?? (direction === 'income' ? 'Other Income' : 'Other Expenses'), transaction_date: at(day).toISOString(),
      source: 'sms', bank_name: bankName, account_last4: '1234', txn_kind: over.txn_kind, ...(over.user_id !== undefined ? { user_id: over.user_id } : {}),
    } as never);
  return { db, sbi, plan, scope, bank };
}
const manual = (planId: string, over: Partial<InvestTxnInput> = {}): InvestTxnInput => ({
  plan_id: planId, kind: 'contribution', amount_paise: 50_000, occurred_at: at(5).toISOString(), status: 'completed', ...over,
});
const queued = async (db: IDatabase) => (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_queue'))!.n;

// ───────────────────────── migration and constraints ─────────────────────────

await test('a fresh database is at v15 with the investment transaction tables, none syncable', async () => {
  const db = await fresh();
  assert.equal(await getCurrentSchemaVersion(db), MIGRATIONS.at(-1)!.version);
  for (const table of ['investment_transactions', 'investment_txn_links', 'transaction_marks']) {
    const cols = (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);
    assert.ok(cols.length > 0, table);
    assert.ok(!cols.includes('sync_status'), `${table} has no sync column`);
    assert.ok(cols.includes('user_id'), `${table} is scoped`);
  }
});

await test('upgrading a populated v13 database adds the tables and keeps plans and ledger rows', async () => {
  const db = new NodeSqliteAdapter() as unknown as IDatabase;
  await db.execAsync('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 13)) { await db.execAsync(m.up); await db.runAsync('INSERT INTO schema_migrations VALUES (?, ?)', m.version, 'x'); }
  await db.runAsync(`INSERT INTO investment_plans (id, user_id, name, investment_type, platform, amount_paise, frequency, start_date, reminder_time, buffer_paise, check_mode, status, created_at, updated_at)
    VALUES ('p1', 'u1', 'Fund', 'mutual_fund', 'groww', 100, 'daily', '2026-12-01', '08:00', 0, 'smart', 'active', 'x', 'x')`);
  assert.equal(await runMigrations(db), MIGRATIONS.length - 13);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM investment_plans'))!.n, 1);
  assert.deepEqual(await listInvestmentTxns(db, 'u1'), []);
});

await test('the database itself refuses inconsistent investment transactions', async () => {
  const { db, plan } = await setup();
  const ins = (kind: string, amount: number, scheduled: string | null = null, cost: number | null = null) => db.runAsync(
    `INSERT INTO investment_transactions (id, user_id, plan_id, kind, amount_paise, occurred_at, occurred_date, scheduled_date, platform, status, source, cost_basis_paise, created_at, updated_at)
     VALUES (lower(hex(randomblob(8))), 'u1', ?, ?, ?, 'x', '2026-12-05', ?, 'phonepe', 'completed', 'manual', ?, 'x', 'x')`, plan.id, kind, amount, scheduled, cost);
  await assert.rejects(ins('contribution', 0)); await assert.rejects(ins('contribution', -5)); await assert.rejects(ins('adjustment', 0));
  await assert.rejects(ins('redemption', 100, '2026-12-05'), 'only contributions have a plan date');
  await assert.rejects(ins('contribution', 100, null, 50), 'only redemptions have a cost');
  await ins('adjustment', -300); await ins('contribution', 100, '2026-12-05');
  await assert.rejects(ins('contribution', 100, '2026-12-05'), 'one live contribution per plan date');
});

// ───────────────────────── validation and manual entries ─────────────────────────

await test('validation explains each problem', () => {
  const bad: [Partial<InvestTxnInput>, RegExp][] = [
    [{ amount_paise: 0 }, /Enter an amount/], [{ amount_paise: -5 }, /minus/], [{ amount_paise: 2.5 }, /Enter an amount/],
    [{ amount_paise: 1e15 }, /too large/], [{ occurred_at: 'nope' }, /valid date/],
    [{ occurred_at: at(9).toISOString() }, /future/], [{ kind: 'redemption', scheduled_date: '2026-12-05' }, /plan date/],
    [{ scheduled_date: '2026-02-30' }, /not valid/], [{ kind: 'redemption', cost_basis_paise: -1 }, /cost/],
    [{ notes: 'x'.repeat(501) }, /notes/], [{ kind: 'bonus' as never }, /kind/],
  ];
  for (const [over, message] of bad) assert.throws(() => validateTxnInput(manual('p', over), NOW), (e: Error) => e instanceof InvestTxnError && message.test(e.message), JSON.stringify(over));
  assert.equal(validateTxnInput(manual('p', { kind: 'adjustment', amount_paise: -500 }), NOW).amount_paise, -500, 'an adjustment may be negative');
  assert.equal(validateTxnInput(manual('p', { occurred_at: at(9).toISOString(), status: 'pending' }), NOW).status, 'pending', 'a pending order may be in the future');
  assert.equal(validateTxnInput(manual('p', { kind: 'dividend', cost_basis_paise: 100 }), NOW).cost_basis_paise, null, 'a cost is kept only on a redemption');
});

await test('a contribution recorded by hand keeps the plan platform as it was, and one plan date is recorded once', async () => {
  const { db, plan, sbi } = await setup();
  const heard: unknown[] = []; const off = onInvestmentTxnsChanged((s) => heard.push(s));
  const t = await recordInvestmentTxn(db, 'u1', manual(plan.id, { scheduled_date: '2026-12-05', account_id: sbi, notes: ' first ' }), NOW);
  off();
  assert.equal(t.platform, 'phonepe'); assert.equal(t.source, 'manual'); assert.equal(t.notes, 'first'); assert.equal(t.occurred_date, '2026-12-05');
  assert.equal(t.transaction_id, null); assert.deepEqual(heard, ['u1']);
  await assert.rejects(recordInvestmentTxn(db, 'u1', manual(plan.id, { scheduled_date: '2026-12-05' }), NOW), /already recorded/);
  // A failed attempt does not take the date: the retry can be recorded.
  await updateInvestmentTxn(db, 'u1', t.id, { ...manual(plan.id, { scheduled_date: '2026-12-05' }), status: 'failed' }, NOW);
  await recordInvestmentTxn(db, 'u1', manual(plan.id, { scheduled_date: '2026-12-05' }), NOW);
  await assert.rejects(recordInvestmentTxn(db, 'u1', manual('nope'), NOW), /no longer exists/);
  await assert.rejects(recordInvestmentTxn(db, 'u1', manual(plan.id, { account_id: 'nope' }), NOW), /bank account/);
});

await test('deleting an entry removes it from history; entries of a deleted plan are hidden', async () => {
  const { db, plan } = await setup();
  const t = await recordInvestmentTxn(db, 'u1', manual(plan.id), NOW);
  await deleteInvestmentTxn(db, 'u1', t.id, NOW);
  assert.equal(await getInvestmentTxn(db, 'u1', t.id), null);
  await recordInvestmentTxn(db, 'u1', manual(plan.id), NOW);
  assert.equal((await listInvestmentTxns(db, 'u1')).length, 1);
  await deletePlan(db, 'u1', plan.id, NOW);
  assert.equal((await listInvestmentTxns(db, 'u1')).length, 0);
  await assert.rejects(recordInvestmentTxn(db, 'u1', manual(plan.id), NOW), /no longer exists/);
});

// ───────────────────────── totals (never guessed) ─────────────────────────

await test('totals: pending shown apart, failed and cancelled nowhere, realized only with a stated cost', () => {
  const x = (kind: string, amount: number, status = 'completed', cost: number | null = null) => ({ kind, amount_paise: amount, status, cost_basis_paise: cost }) as never;
  const base = [x('contribution', 1000), x('contribution', 2000, 'confirmed'), x('contribution', 500, 'pending'), x('contribution', 700, 'failed'), x('contribution', 900, 'cancelled'), x('dividend', 30), x('fee', 10)];
  const a = summarizeTxns(base);
  assert.equal(a.contributedPaise, 3000); assert.equal(a.contributionCount, 2); assert.equal(a.pendingPaise, 500); assert.equal(a.dividendPaise, 30); assert.equal(a.feePaise, 10);
  assert.equal(a.realizedPaise, 0); assert.equal(a.investedAtCostPaise, 3000);
  const unknown = summarizeTxns([...base, x('redemption', 1500)]);
  assert.equal(unknown.redeemedPaise, 1500); assert.equal(unknown.realizedPaise, null, 'no cost stated: no realized figure'); assert.equal(unknown.investedAtCostPaise, null);
  assert.equal(unknown.redemptionsWithoutCost, 1);
  const known = summarizeTxns([...base, x('redemption', 1500, 'completed', 1200), x('adjustment', -100), x('realized_loss', 50)]);
  assert.equal(known.realizedPaise, 300 - 50); assert.equal(known.investedAtCostPaise, 3000 - 100 - 1200);
});

await test('plan dates read recorded, pending, failed, not recorded (never "missed") or upcoming', async () => {
  const { db, plan } = await setup();
  await recordInvestmentTxn(db, 'u1', manual(plan.id, { scheduled_date: '2026-10-05', occurred_at: at(5).toISOString() }), NOW);
  await recordInvestmentTxn(db, 'u1', manual(plan.id, { scheduled_date: '2026-11-05', status: 'failed' }), NOW);
  const txns = await listInvestmentTxns(db, 'u1', { planId: plan.id });
  const out = planDateStatuses(plan, await getPauses(db, 'u1', plan.id), txns, '2026-10-01', '2027-01-31', '2026-12-07');
  assert.deepEqual(out, [
    { date: '2026-10-05', status: 'done' }, { date: '2026-11-05', status: 'failed' }, { date: '2026-12-05', status: 'not_recorded' }, { date: '2027-01-05', status: 'upcoming' },
  ]);
  await pausePlan(db, 'u1', plan.id, at(1)); await resumePlan(db, 'u1', plan.id, at(10));
  const paused = planDateStatuses(plan, await getPauses(db, 'u1', plan.id), txns, '2026-12-01', '2026-12-31', '2026-12-07');
  assert.deepEqual(paused, [], 'a paused date is not a plan date');
});

// ───────────────────────── from a bank payment: the accounting rule ─────────────────────────

await test('a SIP debit recorded as a contribution leaves every spending total, but the recorded balance still follows it', async () => {
  const { db, plan, sbi, bank } = await setup();
  await bank('income', 1_000_000, 1, { counterparty: 'Employer', category: 'Salary' });
  await bank('expense', 20_000, 3, { counterparty: 'Grocer', category: 'Groceries' });
  const sip = await bank('expense', 50_000, 5);
  const before = await getCashFlowSummary(db, 'u1', NOW);
  assert.equal(before.monthExpensePaise, 70_000);
  const queueBefore = await queued(db);

  const t = await recordFromLedger(db, 'u1', sip.id, { planId: plan.id, scheduledDate: '2026-12-05' }, NOW);
  assert.equal(t.kind, 'contribution'); assert.equal(t.amount_paise, 50_000); assert.equal(t.source, 'sms'); assert.equal(t.status, 'completed');
  assert.equal(t.account_id, sbi, 'the bank account is matched from the payment'); assert.equal(t.transaction_id, sip.id);
  assert.equal(t.occurred_at, sip.transaction_date);

  const after = await getCashFlowSummary(db, 'u1', NOW);
  assert.equal(after.monthExpensePaise, 20_000, 'Home: not spending');
  assert.equal(after.monthIncomePaise, 1_000_000);
  assert.equal(after.balancePaise, before.balancePaise, 'recorded balance: the money still left the bank');
  assert.equal(after.balancePaise, 1_000_000 - 70_000);
  assert.equal(await spentPaise(db, 'u1', MONTH, null), 20_000, 'budgets');
  assert.equal(await spentPaise(db, 'u1', MONTH, 'Other Expenses'), 0, 'category budget');
  const breakdown = await categoryBreakdown(db, 'u1', MONTH_RANGE);
  assert.ok(!JSON.stringify(breakdown).includes('Other Expenses'), 'analytics categories');
  const report = await buildMonthlyReport(db, 'u1', MONTH, NOW);
  assert.equal(report.transactions.length, 2, 'monthly report lists only income and spending');
  assert.ok(report.notes.some((n) => /1 payment recorded as investment/.test(n)), 'and says why the SIP is not listed');
  assert.equal((await getDaySummary(db, 'u1', at(5, 20).getTime())).spentPaise, 0, 'daily check-in');
  const points = await loadPoints(db, 'u1', MONTH, MONTH);
  assert.equal(points.filter((p) => p.direction === 'expense').reduce((s, p) => s + p.paise, 0), 20_000, 'cash-flow chart');
  const buckets = await loadDayBuckets(db, 'u1');
  assert.equal(buckets.filter((b) => b.direction === 'expense').reduce((s, b) => s + b.paise, 0), 20_000, 'calendar marks');
  const health = await getLedgerHealth(db, 'u1', at(5, 20));
  assert.equal(health.todayExpensePaise, 0);
  const acct = (await listAccounts(db, 'u1', NOW)).find((a) => a.id === sbi)!;
  assert.equal(acct.monthSpentPaise, 20_000, 'account card spending');

  // The ledger row itself is untouched and nothing new was queued for sync.
  const row = (await new TransactionRepository(db).getById(sip.id))!;
  assert.equal(row.direction, 'expense'); assert.equal(row.txn_kind ?? 'payment', 'payment'); assert.equal(row.amount_paise, 50_000);
  assert.equal(await queued(db), queueBefore, 'linking is local only');
  assert.deepEqual([...await linkedTransactionIds(db, 'u1')], [sip.id]);
  assert.equal((await investmentForLedger(db, 'u1', sip.id))!.planName, 'HDFC Flexi Cap');
});

await test('in-memory rules mirror the SQL rules for linked rows', () => {
  const e = { direction: 'expense', possible_duplicate_of: null };
  assert.equal(countsAsExpense({ ...e, investment_linked: 1 }), false); assert.equal(countsAsExpense(e), true);
  assert.equal(countsAsIncome({ direction: 'income', investment_linked: true }), false);
  assert.equal(countsAsRefund({ direction: 'income', txn_kind: 'refund', investment_linked: true }), false);
  assert.equal(countsAsInvestmentFlow({ ...e, investment_linked: 1 }), true);
  assert.equal(countsAsInvestmentFlow({ ...e, investment_linked: 1, possible_duplicate_of: 'x' }), false);
  assert.equal(countsAsInvestmentFlow(e), false);
});

await test('a redemption credit is not income; its realized result is known only with a cost', async () => {
  const { db, plan, bank } = await setup();
  await recordInvestmentTxn(db, 'u1', manual(plan.id, { amount_paise: 100_000, occurred_at: at(2).toISOString() }), NOW);
  const credit = await bank('income', 120_000, 6, { counterparty: 'HDFC MF redemption' });
  const r = await recordFromLedger(db, 'u1', credit.id, { planId: plan.id, scheduledDate: '2026-12-05', costBasisPaise: 100_000 }, NOW);
  assert.equal(r.kind, 'redemption'); assert.equal(r.scheduled_date, null, 'a redemption has no plan date'); assert.equal(r.cost_basis_paise, 100_000);
  const s = await getCashFlowSummary(db, 'u1', NOW);
  assert.equal(s.monthIncomePaise, 0, 'not income'); assert.equal(s.balancePaise, 120_000, 'but the money reached the bank');
  const totals = summarizeTxns(await listInvestmentTxns(db, 'u1'));
  assert.equal(totals.redeemedPaise, 120_000); assert.equal(totals.realizedPaise, 20_000); assert.equal(totals.investedAtCostPaise, 0);
});

await test('payments that cannot be investments are refused with a reason; nothing is linked twice', async () => {
  const { db, plan, bank } = await setup();
  const transfer = await bank('expense', 500, 5, { txn_kind: 'transfer' });
  const refund = await bank('income', 500, 5, { txn_kind: 'refund' });
  const cash = await bank('expense', 500, 5, { txn_kind: 'cash_withdrawal' });
  await assert.rejects(recordFromLedger(db, 'u1', transfer.id, { planId: plan.id }, NOW), /own transfer/);
  await assert.rejects(recordFromLedger(db, 'u1', refund.id, { planId: plan.id }, NOW), /refund/);
  await assert.rejects(recordFromLedger(db, 'u1', cash.id, { planId: plan.id }, NOW), /cash withdrawal/);
  assert.match(ledgerIneligibility({ direction: 'expense', txn_kind: 'payment', possible_duplicate_of: null, deleted_at: null }, true)!, /split/);
  assert.match(ledgerIneligibility({ direction: 'expense', txn_kind: 'payment', possible_duplicate_of: 'x', deleted_at: null }, false)!, /duplicate/);
  const sip = await bank('expense', 50_000, 5);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await assert.rejects(recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW), /already recorded/);
  const second = await bank('expense', 50_000, 5);
  await recordFromLedger(db, 'u1', second.id, { planId: plan.id, scheduledDate: '2026-12-05' }, NOW);
  const third = await bank('expense', 50_000, 5);
  await assert.rejects(recordFromLedger(db, 'u1', third.id, { planId: plan.id, scheduledDate: '2026-12-05' }, NOW), /already recorded for this plan date/);
  assert.equal(await db.getFirstAsync('SELECT 1 FROM investment_txn_links WHERE transaction_id = ?', third.id), null, 'a refused link leaves nothing behind');
  await assert.rejects(recordFromLedger(db, 'u2', sip.id, { planId: plan.id }, NOW), /no longer exists/, 'another person cannot link it');
});

await test('a payment can be attached to the entry typed earlier instead of creating a second one', async () => {
  const { db, plan, bank } = await setup();
  const typed = await recordInvestmentTxn(db, 'u1', manual(plan.id, { scheduled_date: '2026-12-05', status: 'pending', occurred_at: at(5, 8).toISOString() }), NOW);
  await recordInvestmentTxn(db, 'u1', manual(plan.id, { amount_paise: 999, occurred_at: at(5).toISOString() }), NOW);
  const sip = await bank('expense', 50_000, 6);
  const candidates = await matchingEntries(db, 'u1', sip.id);
  assert.deepEqual(candidates.map((c) => c.id), [typed.id], 'same amount, nearby, not yet linked');
  const t = await recordFromLedger(db, 'u1', sip.id, { planId: plan.id, attachTo: typed.id }, NOW);
  assert.equal(t.id, typed.id); assert.equal(t.status, 'completed'); assert.equal(t.occurred_at, sip.transaction_date, 'the bank date wins');
  assert.equal(t.scheduled_date, '2026-12-05', 'keeps its plan date');
  assert.equal((await listInvestmentTxns(db, 'u1')).length, 2, 'no second entry');
  assert.deepEqual(await matchingEntries(db, 'u1', sip.id), [], 'a linked entry is no longer offered');

  // Undo: the typed entry stays (as typed), the payment is spending again.
  await unlinkLedger(db, 'u1', sip.id, NOW);
  assert.ok(await getInvestmentTxn(db, 'u1', typed.id));
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 50_000);
});

await test('a linked entry follows its payment; removing it makes the payment ordinary spending again', async () => {
  const { db, plan, bank } = await setup();
  const sip = await bank('expense', 50_000, 5);
  const t = await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  const same = { kind: t.kind, amount_paise: t.amount_paise, occurred_at: t.occurred_at, status: t.status };
  await assert.rejects(updateInvestmentTxn(db, 'u1', t.id, { ...same, amount_paise: 1 }, NOW), /follow that payment/);
  await assert.rejects(updateInvestmentTxn(db, 'u1', t.id, { ...same, status: 'failed' }, NOW), /went through/);
  const edited = await updateInvestmentTxn(db, 'u1', t.id, { ...same, notes: 'Dec SIP', scheduled_date: '2026-12-05' }, NOW);
  assert.equal(edited.notes, 'Dec SIP'); assert.equal(edited.scheduled_date, '2026-12-05');
  await unlinkLedger(db, 'u1', sip.id, NOW);
  assert.equal(await getInvestmentTxn(db, 'u1', t.id), null, 'an entry created from the payment goes with it');
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 50_000);
  // Deleting the entry from the investments side also frees the payment.
  const again = await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await deleteInvestmentTxn(db, 'u1', again.id, NOW);
  assert.equal((await linkedTransactionIds(db, 'u1')).size, 0);
});

await test('a payment recorded as an investment cannot be split, and a split payment cannot be recorded', async () => {
  const { db, plan, bank } = await setup();
  const sip = await bank('expense', 50_000, 5);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  const split = (id: string) => createSplitExpense(db, 'u1', { transactionId: id, title: 'x', category: 'Other Expenses', totalPaise: 50_000, expenseDate: at(5).toISOString(),
    mode: 'equal', participants: [{ party: SELF }], payers: [{ party: SELF, paidPaise: 50_000 }] } as never);
  await assert.rejects(split(sip.id), /recorded as an investment/);
  const dinner = await bank('expense', 50_000, 5);
  await split(dinner.id);
  await assert.rejects(recordFromLedger(db, 'u1', dinner.id, { planId: plan.id }, NOW), /split/);
});

// ───────────────────────── credit-card bills ─────────────────────────

await test('a card bill payment is not a second expense; unmarking restores it', async () => {
  const { db, plan, bank } = await setup();
  await bank('expense', 3_000, 2, { counterparty: 'Card purchase', category: 'Shopping' });
  const bill = await bank('expense', 3_000, 6, { counterparty: 'HDFC Credit Card' });
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 6_000, 'counted twice before');
  await markCardBillPayment(db, 'u1', bill.id, NOW);
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 3_000, 'the purchase once');
  assert.equal((await new TransactionRepository(db).getById(bill.id))!.txn_kind, 'transfer');
  assert.equal(await isCardBillPayment(db, bill.id), true);
  await assert.rejects(recordFromLedger(db, 'u1', bill.id, { planId: plan.id }, NOW), /own transfer/);
  await unmarkCardBillPayment(db, 'u1', bill.id);
  assert.equal(await isCardBillPayment(db, bill.id), false);
  assert.equal((await getCashFlowSummary(db, 'u1', NOW)).monthExpensePaise, 6_000);
  const income = await bank('income', 100, 6);
  await assert.rejects(markCardBillPayment(db, 'u1', income.id, NOW), /paid out/);
  const sip = await bank('expense', 50_000, 5);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await assert.rejects(markCardBillPayment(db, 'u1', sip.id, NOW), /investment/);
});

// ───────────────────────── privacy, merge, delete, sync ─────────────────────────

await test('investment transactions are private to their owner, guest included', async () => {
  const { db, plan } = await setup('u1');
  await recordInvestmentTxn(db, 'u1', manual(plan.id), NOW);
  assert.equal((await listInvestmentTxns(db, 'u2')).length, 0);
  assert.equal((await listInvestmentTxns(db, null)).length, 0);
  await assert.rejects(recordInvestmentTxn(db, 'u2', manual(plan.id), NOW), /no longer exists/);
  const guest = await setup(null);
  await recordInvestmentTxn(guest.db, null, manual(guest.plan.id), NOW);
  assert.equal((await listInvestmentTxns(guest.db, null)).length, 1);
  assert.equal((await listInvestmentTxns(guest.db, 'u1')).length, 0);
});

await test('merging accounts moves investment transactions; deleting local data removes them, links and marks', async () => {
  const { db, plan, sbi, bank } = await setup();
  const other = await createAccount(db, 'u1', { bankKey: 'bob', last4: '5678' });
  const t = await recordInvestmentTxn(db, 'u1', manual(plan.id, { account_id: other }), NOW);
  await mergeAccounts(db, 'u1', other, sbi);
  assert.equal((await getInvestmentTxn(db, 'u1', t.id))!.account_id, sbi);
  const sip = await bank('expense', 50_000, 5); await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  const bill = await bank('expense', 100, 5); await markCardBillPayment(db, 'u1', bill.id, NOW);
  const keep = await setup('u2');
  await recordInvestmentTxn(keep.db, 'u2', manual(keep.plan.id), NOW);
  await deleteUserLocalData('u1', db);
  for (const table of ['investment_transactions', 'investment_txn_links', 'transaction_marks']) {
    assert.equal((await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n, 0, table);
  }
  assert.equal((await listInvestmentTxns(keep.db, 'u2')).length, 1);
});

await test('no investment transaction or link ever reaches the sync queue', async () => {
  const { db, plan, bank } = await setup();
  const sip = await bank('expense', 50_000, 5);
  const before = await queued(db);
  const t = await recordInvestmentTxn(db, 'u1', manual(plan.id), NOW);
  await updateInvestmentTxn(db, 'u1', t.id, { ...manual(plan.id), notes: 'x' }, NOW);
  await deleteInvestmentTxn(db, 'u1', t.id, NOW);
  await recordFromLedger(db, 'u1', sip.id, { planId: plan.id }, NOW);
  await unlinkLedger(db, 'u1', sip.id, NOW);
  assert.equal(await queued(db), before);
  const payloads = await db.getAllAsync<{ payload: string }>('SELECT payload FROM sync_queue');
  for (const p of payloads) assert.doesNotMatch(p.payload, /invest/i);
});

await test('presentation migration dry run, balance invariance and idempotency', async () => {
  const { db, scope, bank, plan, sbi } = await setup();
  await db.execAsync(`DROP VIEW v_transaction_presentation;
    DROP TRIGGER remember_investment_category; DROP TRIGGER forget_investment_category;
    DROP TRIGGER remember_card_bill_category; DROP TRIGGER forget_card_bill_category;
    DROP TRIGGER move_investment_category; DROP TRIGGER move_card_bill_category;
    DROP TABLE transaction_category_history; DELETE FROM schema_migrations WHERE version = 15;`);
  await recordBalance(db, scope, sbi, 200000, { source: 'manual', capturedAt: at(1).toISOString(), now: at(1) });
  await bank('expense', 10000, 3, { category: 'Food & Dining' });
  const investment = await bank('expense', 20000, 4, { category: 'Groceries' });
  const card = await bank('expense', 30000, 5, { category: 'Bills & Utilities' });
  await recordFromLedger(db, scope, investment.id, { planId: plan.id });
  await markCardBillPayment(db, scope, card.id);
  const investments = (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM investment_txn_links'))!.n;
  const cardBills = (await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM transaction_marks WHERE mark = 'card_bill_payment'"))!.n;
  console.log('Presentation fixture dry run: ' + investments + ' investment, ' + cardBills + ' card bill');
  assert.deepEqual([investments, cardBills], [1, 1]);
  const snapshot = async () => {
    const account = (await listAccounts(db, scope, NOW)).find((entry) => entry.id === sbi)!;
    return {
      spending: (await getCashFlowSummary(db, scope, NOW)).monthExpensePaise,
      spentThisMonth: account.monthSpentPaise,
      budget: await spentPaise(db, scope, MONTH, 'Food & Dining'),
      bankBalance: account.balance?.amount_paise,
      originalLedger: await db.getAllAsync('SELECT id, amount_paise, transaction_date, category, category_id FROM transactions ORDER BY id'),
    };
  };
  const before = await snapshot();
  console.log('Before migration (paise):', JSON.stringify([before.spending, before.spentThisMonth, before.budget, before.bankBalance]));
  assert.equal(await runMigrations(db), 1);
  await db.execAsync(TRANSACTION_PRESENTATION_SQL);
  assert.equal(await runMigrations(db), 0);
  const after = await snapshot();
  console.log('After migration (paise):', JSON.stringify([after.spending, after.spentThisMonth, after.budget, after.bankBalance]));
  assert.deepEqual(after, before);
  assert.deepEqual([after.spending, after.spentThisMonth, after.budget, after.bankBalance], [10000, 10000, 10000, 140000]);
  const projected = await db.getAllAsync<{ category: string }>('SELECT category FROM v_transaction_presentation ORDER BY category');
  assert.deepEqual(projected.map((entry) => entry.category), ['Credit card payment', 'Investment']);
  const canonical = 'canonical-investment';
  await new TransactionRepository(db).adoptCanonicalId(investment.id, canonical);
  const migratedInvestment = { ...investment, id: canonical };
  const original = await restorableCategory(db, migratedInvestment);
  assert.deepEqual(original, { category: 'Groceries', category_id: 'cat-groceries' });
  await db.runAsync("DELETE FROM categories WHERE id = 'cat-groceries'");
  assert.deepEqual(await restorableCategory(db, migratedInvestment), { category: 'Other Expenses', category_id: 'cat-other-exp' });
  await unlinkLedger(db, scope, canonical);
  assert.equal(await db.getFirstAsync('SELECT id FROM v_transaction_presentation WHERE id = ?', canonical), null);
  await unmarkCardBillPayment(db, scope, card.id);
  assert.equal(await db.getFirstAsync('SELECT id FROM v_transaction_presentation WHERE id = ?', card.id), null);
});

await test('dashboard redesign preserves all Home, Analytics and individual budget amounts', async () => {
  const { db, scope, bank, plan } = await setup();
  await bank('income', 130000, 2);
  await bank('income', 5000, 3, { txn_kind: 'refund' });
  await bank('expense', 60000, 3, { category: 'Food & Dining' });
  await bank('expense', 40000, 4, { category: 'Groceries' });
  const investment = await bank('expense', 8000, 5);
  await recordFromLedger(db, scope, investment.id, { planId: plan.id });
  await saveBudget(db, scope, { category: 'Food & Dining', amountPaise: 100000 });
  await saveBudget(db, scope, { category: 'Groceries', amountPaise: 50000 });
  const home = await getCashFlowSummary(db, scope, NOW);
  const analytics = await categoryBreakdown(db, scope, MONTH_RANGE);
  const previous = await getBudgetProgress(db, scope, MONTH);
  const dashboard = await getBudgetDashboard(db, scope, MONTH);
  assert.deepEqual(dashboard.rows, previous);
  assert.equal(dashboard.totalSpent, analytics.totalPaise);
  const figures = {
    home: [home.monthIncomePaise, home.monthExpensePaise, home.monthInvestedPaise, home.netPaise],
    analytics: analytics.totalPaise, categories: analytics.slices.map((row) => [row.category, row.totalPaise, row.percentTenths]),
    budgets: dashboard.rows.map((row) => [row.budget.category, row.spentPaise]).sort(),
  };
  assert.deepEqual(figures, { home: [130000, 100000, 8000, 35000], analytics: 100000,
    categories: [['Food & Dining', 60000, 600], ['Groceries', 40000, 400]], budgets: [['Food & Dining', 60000], ['Groceries', 40000]] });
  const points = await loadPoints(db, scope, MONTH, MONTH);
  const daily = buildDaily(points, MONTH);
  const weekly = buildWeekly(points, MONTH);
  const monthly = buildMonthly(points, MONTH);
  const visibleMonthly = buildMonthly(points, MONTH, 6, true);
  const panel = (bucket: (typeof daily)[number]) => [bucket.incomePaise, bucket.expensePaise, bucket.netPaise];
  assert.deepEqual(totalsOf(daily), totalsOf(weekly));
  assert.deepEqual(totalsOf(monthly), totalsOf(visibleMonthly));
  assert.deepEqual(panel(daily[2]), [0, 60000, -60000]);
  assert.deepEqual(panel(weekly[0]), [130000, 100000, 30000]);
  assert.deepEqual(panel(visibleMonthly[5]), [130000, 100000, 30000]);
  assert.equal(home.netPaise - visibleMonthly[5].netPaise, home.monthRefundPaise);
  console.log('Chart parity fixture (paise):', JSON.stringify({
    selectedDay: panel(daily[2]), selectedWeek: panel(weekly[0]), selectedMonth: panel(visibleMonthly[5]), refunds: home.monthRefundPaise,
  }));
  console.log('Dashboard parity fixture (paise, percentage tenths):', JSON.stringify(figures));
});

console.log(`\n${passed} investment transaction tests passed`);
