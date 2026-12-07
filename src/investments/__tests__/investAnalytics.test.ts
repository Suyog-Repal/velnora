/**
 * Investment analytics and exports: ranges, calendar vs financial years, monthly series, allocation shares that add up
 * to 100%, period analysis (statuses, "not recorded" dates, realized only when known, comparison only when meaningful),
 * the calendar, and CSV/PDF exports that respect the range and never claim a valuation. All data is invented.
 */
import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import type { IDatabase } from '../../db/types.ts';
import { createAccount } from '../../services/accountService.ts';
import type { ReportExportPort } from '../../services/monthlyReportExport.ts';
import {
  allocation, analyzePeriod, calendarMonth, compareContributions, dayTone, loadInvestData, monthPeriod, monthlySeries, monthsBetween, rangeFor,
  shiftMonth, shiftMonths, yearOf, yearPeriod, yearTitle,
} from '../analytics.ts';
import { buildInvestCsv, csvColumns, exportInvestments, investFileName, renderInvestHtml, type ExportContext } from '../investExport.ts';
import { createPlan, pausePlan, resumePlan } from '../planService.ts';
import { recordInvestmentTxn, type InvestTxnInput } from '../txnService.ts';
import type { PlanInput } from '../types.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const at = (y: number, m0: number, d: number, h = 9) => new Date(y, m0, d, h, 0, 0);
const NOW = at(2026, 11, 7, 12);
const TODAY = '2026-12-07';
const INR = { symbol: '₹', groupSeparator: ',', indianGrouping: true };

const planInput = (over: Partial<PlanInput>): PlanInput => ({
  name: 'Flexi Cap', investment_type: 'mutual_fund', platform: 'phonepe', amount_paise: 50_000, frequency: 'monthly', day_of_month: 5,
  start_date: '2026-09-01', reminder_time: '08:00', funding_account_id: 'x', check_mode: 'smart', ...over,
});

async function setup() {
  const db = new NodeSqliteAdapter() as unknown as IDatabase; await runMigrations(db);
  const acct = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  const flexi = await createPlan(db, 'u1', planInput({ funding_account_id: acct }), at(2026, 8, 1));
  const index = await createPlan(db, 'u1', planInput({ name: 'Nifty Index', platform: 'groww', amount_paise: 20_000, day_of_month: 10, funding_account_id: acct }), at(2026, 8, 1));
  const rec = (plan: string, over: Partial<InvestTxnInput>) => recordInvestmentTxn(db, 'u1', { plan_id: plan, kind: 'contribution', amount_paise: 50_000, occurred_at: NOW.toISOString(), status: 'completed', ...over }, NOW);
  // Flexi: Sep, Oct, Dec recorded; Nov not recorded. Index: Sep, Oct, Nov recorded, Nov failed retry; a pending Dec.
  await rec(flexi.id, { scheduled_date: '2026-09-05', occurred_at: at(2026, 8, 5).toISOString() });
  await rec(flexi.id, { scheduled_date: '2026-10-05', occurred_at: at(2026, 9, 5).toISOString() });
  await rec(flexi.id, { scheduled_date: '2026-12-05', occurred_at: at(2026, 11, 5).toISOString() });
  await rec(index.id, { amount_paise: 20_000, scheduled_date: '2026-09-10', occurred_at: at(2026, 8, 10).toISOString() });
  await rec(index.id, { amount_paise: 20_000, scheduled_date: '2026-10-10', occurred_at: at(2026, 9, 10).toISOString() });
  await rec(index.id, { amount_paise: 20_000, scheduled_date: '2026-11-10', occurred_at: at(2026, 10, 10).toISOString(), status: 'failed' });
  await rec(index.id, { amount_paise: 20_000, scheduled_date: '2026-11-10', occurred_at: at(2026, 10, 11).toISOString() });
  await rec(index.id, { amount_paise: 20_000, occurred_at: at(2026, 11, 6).toISOString(), status: 'pending' });
  // A one-off top-up (no plan date) and a redemption without a stated cost.
  await rec(flexi.id, { amount_paise: 10_000, occurred_at: at(2026, 10, 20).toISOString() });
  await rec(flexi.id, { kind: 'redemption', amount_paise: 30_000, occurred_at: at(2026, 10, 25).toISOString() });
  return { db, acct, flexi, index, data: await loadInvestData(db, 'u1') };
}

await test('ranges: rolling 1M/3M/6M/1Y end today; All starts at the first record; custom is ordered', async () => {
  const empty = { plans: [], txns: [] };
  assert.deepEqual(rangeFor('1m', TODAY, empty), { from: '2026-11-08', to: TODAY });
  assert.deepEqual(rangeFor('3m', TODAY, empty), { from: '2026-09-08', to: TODAY });
  assert.deepEqual(rangeFor('1y', TODAY, empty), { from: '2025-12-08', to: TODAY });
  assert.equal(shiftMonths('2026-03-31', -1), '2026-02-28', 'clamped to the month end');
  assert.deepEqual(rangeFor('all', TODAY, empty), { from: TODAY, to: TODAY });
  const { data } = await setup();
  assert.equal(rangeFor('all', TODAY, data).from, '2026-09-01');
  assert.deepEqual(rangeFor('custom', TODAY, data, { from: '2026-12-01', to: '2026-10-01' }), { from: '2026-10-01', to: '2026-12-01' });
});

await test('calendar year vs financial year (April–March), clearly named', () => {
  assert.deepEqual(yearPeriod(2026, 'calendar'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(yearPeriod(2026, 'financial'), { from: '2026-04-01', to: '2027-03-31' });
  assert.equal(yearOf('2027-02-10', 'financial'), 2026); assert.equal(yearOf('2027-04-01', 'financial'), 2027); assert.equal(yearOf('2027-02-10', 'calendar'), 2027);
  assert.match(yearTitle(2026, 'financial'), /FY 2026–27/); assert.match(yearTitle(2026, 'calendar'), /calendar year/);
  assert.deepEqual(monthPeriod('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.deepEqual(monthsBetween({ from: '2026-11-15', to: '2027-01-02' }), ['2026-11', '2026-12', '2027-01']);
});

await test('monthly series counts settled money only, every month present', async () => {
  const { data } = await setup();
  const s = monthlySeries(data.txns, { from: '2026-09-01', to: '2026-12-31' });
  assert.deepEqual(s.map((b) => [b.month, b.contributedPaise, b.contributions, b.redeemedPaise]), [
    ['2026-09', 70_000, 2, 0], ['2026-10', 70_000, 2, 0], ['2026-11', 30_000, 2, 30_000], ['2026-12', 50_000, 1, 0],
  ], 'failed and pending are not in the bars');
  assert.equal(s[0].label, 'Sep 26');
});

await test('allocation is by amount contributed, adds up to exactly 100%, and can group by plan, platform or type', async () => {
  const { data } = await setup();
  const p = { from: '2026-09-01', to: TODAY };
  const byPlan = allocation(data, p, 'plan');
  assert.deepEqual(byPlan.map((x) => [x.label, x.paise]), [['Flexi Cap', 160_000], ['Nifty Index', 60_000]]);
  assert.equal(byPlan.reduce((s, x) => s + x.tenths, 0), 1000);
  assert.deepEqual(allocation(data, p, 'platform').map((x) => x.label), ['PhonePe', 'Groww']);
  assert.deepEqual(allocation(data, p, 'type').map((x) => [x.label, x.tenths]), [['Mutual fund', 1000]]);
  const thirds = allocation({ ...data, txns: data.txns.filter((t) => t.kind === 'contribution').slice(0, 3).map((t, i) => ({ ...t, amount_paise: 100, plan_id: [data.plans[0].id, data.plans[1].id, data.plans[0].id][i] })) }, p, 'plan');
  assert.equal(thirds.reduce((s, x) => s + x.tenths, 0), 1000, 'rounding never loses a tenth');
  assert.deepEqual(allocation(data, { from: '2020-01-01', to: '2020-12-31' }, 'plan'), []);
});

await test('a month: statuses, not-recorded plan dates, unknown realized, per-plan breakdown', async () => {
  const { data, flexi } = await setup();
  const nov = analyzePeriod(data, monthPeriod('2026-11'), TODAY);
  assert.equal(nov.totals.contributedPaise, 30_000); assert.equal(nov.failedCount, 1); assert.equal(nov.totals.redeemedPaise, 30_000);
  assert.equal(nov.totals.realizedPaise, null, 'no cost stated: unknown, not zero');
  assert.equal(nov.notRecordedCount, 1, 'Flexi 5 Nov was not recorded'); assert.equal(nov.recordedDates, 1);
  assert.deepEqual(nov.perPlan.find((r) => r.planId === flexi.id), { planId: flexi.id, name: 'Flexi Cap', platform: 'PhonePe', contributedPaise: 10_000, contributions: 1, redeemedPaise: 30_000, notRecorded: 1 });
  const dec = analyzePeriod(data, monthPeriod('2026-12'), TODAY);
  assert.equal(dec.totals.pendingPaise, 20_000); assert.equal(dec.notRecordedCount, 0, 'Index 10 Dec is still upcoming, not "not recorded"');
  const cmp = compareContributions(dec, nov)!;
  assert.equal(cmp.previousPaise, 30_000); assert.equal(cmp.changePaise, 20_000); assert.equal(cmp.changeTenths, 667);
  assert.equal(compareContributions(analyzePeriod(data, monthPeriod('2026-09'), TODAY), analyzePeriod(data, monthPeriod('2026-08'), TODAY)), null, 'nothing before: no comparison');
});

await test('a paused stretch has no plan dates, so it is never "not recorded"', async () => {
  const { db, flexi } = await setup();
  await pausePlan(db, 'u1', flexi.id, at(2026, 10, 1)); await resumePlan(db, 'u1', flexi.id, at(2026, 10, 30));
  const data = await loadInvestData(db, 'u1');
  assert.equal(analyzePeriod(data, monthPeriod('2026-11'), TODAY).notRecordedCount, 0);
});

await test('calendar: plan dates with their status, one-off contributions apart, the strongest tone per day', async () => {
  const { data } = await setup();
  const nov = calendarMonth(data, 2026, 10, TODAY);
  assert.deepEqual(nov.get('2026-11-05')!.scheduled.map((e) => e.status), ['not_recorded']);
  assert.deepEqual(nov.get('2026-11-10')!.scheduled.map((e) => e.status), ['done'], 'the completed retry wins over the failed try');
  assert.equal(nov.get('2026-11-20')!.extraPaise, 10_000); assert.equal(dayTone(nov.get('2026-11-20')!), 'extra');
  assert.equal(nov.get('2026-11-25'), undefined, 'a redemption is not a contribution day');
  const dec = calendarMonth(data, 2026, 11, TODAY);
  assert.equal(dayTone(dec.get('2026-12-05')!), 'done'); assert.equal(dayTone(dec.get('2026-12-10')!), 'upcoming');
  assert.equal(dec.get('2026-12-06'), undefined, 'a pending one-off is not shown as paid');
});

const ctxFor = (data: ExportContext['data'], acct: string, period = { from: '2026-11-01', to: '2026-11-30' }): ExportContext =>
  ({ data, period, today: TODAY, currencyCode: 'INR', money: INR, accounts: new Map([[acct, 'SBI ··1234']]), generatedAt: NOW });

await test('CSV: only the range, oldest first, contributions and redemptions in separate columns, safe cells', async () => {
  const { data, acct } = await setup();
  const csv = buildInvestCsv(ctxFor(data, acct));
  assert.ok(csv.startsWith('﻿')); assert.ok(csv.endsWith('\r\n'));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines[0], csvColumns('INR').join(','));
  assert.equal(lines.length, 1 + 4, 'four entries in November (failed one included, marked failed)');
  const cells = lines.slice(1).map((l) => l.split(','));
  assert.deepEqual(cells.map((c) => c[0]), ['2026-11-10', '2026-11-11', '2026-11-20', '2026-11-25']);
  assert.deepEqual([cells[0][5], cells[0][6], cells[0][7]], ['Contribution', 'Failed', '200.00']);
  assert.deepEqual([cells[3][5], cells[3][7], cells[3][8], cells[3][9]], ['Redemption', '', '300.00', '']);
  assert.doesNotMatch(csv, /value|return|NAV/i, 'no valuation column');
  assert.equal(investFileName('csv', { from: '2026-11-01', to: '2026-11-30' }), 'Velnora_Investments_2026-11-01_to_2026-11-30.csv');
});

await test('PDF: totals for the range, unknown realized, current value "Not available", text escaped', async () => {
  const { db, data, acct, flexi } = await setup();
  const html = renderInvestHtml(ctxFor(data, acct));
  assert.match(html, /Contributed<\/div><div class="cv">₹300<\/div>/);
  assert.match(html, /Realized gain \/ loss<\/div><div class="cv">Unknown/);
  assert.match(html, /Current value<\/div><div class="cv">Not available/);
  assert.doesNotMatch(html, /₹500/, 'December is outside the range');
  await recordInvestmentTxn(db, 'u1', { plan_id: flexi.id, kind: 'dividend', amount_paise: 100, occurred_at: at(2026, 10, 26).toISOString(), status: 'completed', notes: '<script>x</script>' }, NOW);
  const withName = renderInvestHtml(ctxFor({ ...(await loadInvestData(db, 'u1')), plans: data.plans.map((p) => ({ ...p, name: '<b>Fund & Co</b>' })) }, acct));
  assert.match(withName, /&lt;b&gt;Fund &amp; Co&lt;\/b&gt;/); assert.doesNotMatch(withName, /<b>Fund/);
});

await test('export flow: writes the file, shares it, and reports a cancelled share without failing', async () => {
  const { data, acct } = await setup();
  const written: Record<string, string> = {};
  let shareError: Error | null = null;
  const port: ReportExportPort = {
    prepareDir: async () => 'cache/', printHtmlToPdf: async () => 'cache/tmp.pdf', moveFile: async (_f, to) => { written[to] = 'pdf'; },
    writeUtf8: async (uri, text) => { written[uri] = text; }, canShare: async () => true,
    share: async () => { if (shareError) throw shareError; },
  };
  const ok = await exportInvestments(port, ctxFor(data, acct), 'csv');
  assert.ok(ok.ok); assert.ok(written['cache/Velnora_Investments_2026-11-01_to_2026-11-30.csv'].includes('Redemption'));
  assert.ok((await exportInvestments(port, ctxFor(data, acct), 'pdf')).ok);
  shareError = new Error('User cancelled');
  const cancelled = await exportInvestments(port, ctxFor(data, acct), 'csv');
  assert.equal(cancelled.ok, false); assert.equal(!cancelled.ok && cancelled.cancelled, true);
});

console.log(`\n${passed} investment analytics tests passed`);
