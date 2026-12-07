/**
 * Investment reminders, JS side: the copy handed to the native engine, keeping it current (claims, owners, debounce,
 * change listeners), reminder health and balance wording, the notification link, and the Android wiring.
 * Native behaviour itself is covered by VelnoraInvestRulesTest / VelnoraInvestTimingTest (JVM) and the device checklist.
 */
process.env.TZ = 'Asia/Kolkata';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import type { IDatabase } from '../../db/types.ts';
import { createAccount, mergeAccounts, setAccountArchived } from '../../services/accountService.ts';
import { recordBalance, setStaleHours } from '../../services/accountBalanceService.ts';
import { parseReviewLink } from '../../services/reviewLinks.ts';
import { CURRENCIES } from '../../ui/currency.ts';
import { buildMirror, flushInvestmentAlarmSync, HORIZON_DAYS, installInvestmentAlarmSync, requestInvestmentAlarmSync, syncInvestmentAlarmsNow, type InvestMirror } from '../alarmMirror.ts';
import { evaluateDue } from '../checkRules.ts';
import { setNotifyPref } from '../notifyPrefs.ts';
import { archivePlan, createPlan, deletePlan, listPlanViews, pausePlan, updatePlan } from '../planService.ts';
import { balanceLineFor, describeCheck, reminderHealth, type InvestNativeStatus } from '../reminderStatus.ts';
import type { PlanInput } from '../types.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const NOW = new Date(2026, 11, 7, 7, 0, 0); // Monday 7 Dec 2026, 07:00 IST
const INR = CURRENCIES[0];
const input = (accountId: string, over: Partial<PlanInput> = {}): PlanInput => ({
  name: 'Flexi Cap', investment_type: 'mutual_fund', platform: 'phonepe', amount_paise: 2000, frequency: 'daily',
  start_date: '2026-12-01', reminder_time: '08:00', funding_account_id: accountId, check_mode: 'smart', ...over,
});
async function setup(scope: string | null = 'u1') {
  const db = new NodeSqliteAdapter() as unknown as IDatabase;
  await runMigrations(db);
  const sbi = await createAccount(db, scope, { bankKey: 'sbi', last4: '1234' });
  const bob = await createAccount(db, scope, { bankKey: 'bob', last4: '5678' });
  return { db, sbi, bob };
}

// ───────────────────────── the copy ─────────────────────────

await test('only active plans are handed over, with their dates from yesterday to the horizon', async () => {
  const { db, sbi } = await setup();
  const daily = await createPlan(db, 'u1', input(sbi), NOW);
  const monthly = await createPlan(db, 'u1', input(sbi, { name: 'Month end', frequency: 'monthly', day_of_month: 31, amount_paise: 500000 }), NOW);
  const paused = await createPlan(db, 'u1', input(sbi, { name: 'Paused' }), NOW); await pausePlan(db, 'u1', paused.id, NOW);
  const archived = await createPlan(db, 'u1', input(sbi, { name: 'Archived' }), NOW); await archivePlan(db, 'u1', archived.id, NOW);
  const deleted = await createPlan(db, 'u1', input(sbi, { name: 'Deleted' }), NOW); await deletePlan(db, 'u1', deleted.id, NOW);
  await createPlan(db, 'u1', input(sbi, { name: 'Ended', start_date: '2026-11-01', end_date: '2026-12-06' }), NOW);
  const m = await buildMirror(db, 'u1', NOW, INR);
  assert.deepEqual(m.plans.map((p) => p.name).sort(), ['Flexi Cap', 'Month end']);
  const dailyDates = m.occurrences.filter((o) => o.planId === daily.id).map((o) => o.date);
  assert.equal(dailyDates[0], '2026-12-06', 'from yesterday');
  assert.equal(dailyDates.length, HORIZON_DAYS + 2, 'yesterday, today and the horizon');
  const monthDates = m.occurrences.filter((o) => o.planId === monthly.id).map((o) => o.date);
  assert.deepEqual(monthDates.slice(0, 4), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31'], 'the 31st becomes the last day of short months');
  assert.equal(m.owner, 'u1');
  assert.equal(m.version, 1);
});

await test('plan fields the native engine reads are all present and typed', async () => {
  const { db, sbi } = await setup();
  await createPlan(db, 'u1', input(sbi, { buffer_paise: 3000, platform: 'groww', check_mode: 'reminder', reminder_time: '19:45' }), NOW);
  const p = (await buildMirror(db, 'u1', NOW, INR)).plans[0];
  assert.deepEqual(p, {
    id: p.id, name: 'Flexi Cap', amountPaise: 2000, frequency: 'daily', accountId: sbi, accountLabel: 'SBI ··1234', bufferPaise: 3000,
    mode: 'reminder', platformLabel: 'Groww', word: 'SIP', reminderTime: '19:45',
  });
});

await test('balances: the latest per funding account, reliability kept, unrelated accounts left out', async () => {
  const { db, sbi, bob } = await setup();
  const other = await createAccount(db, 'u1', { bankKey: 'hdfc', last4: '9999' });
  await recordBalance(db, 'u1', sbi, 1000, { capturedAt: new Date(2026, 11, 6, 9).toISOString(), now: NOW });
  await recordBalance(db, 'u1', sbi, 5000, { capturedAt: new Date(2026, 11, 6, 20).toISOString(), source: 'sms', reliable: false, now: NOW });
  await recordBalance(db, 'u1', other, 99999, { now: NOW });
  await createPlan(db, 'u1', input(sbi), NOW);
  await createPlan(db, 'u1', input(bob, { name: 'No balance yet' }), NOW);
  const m = await buildMirror(db, 'u1', NOW, INR);
  assert.deepEqual(m.balances, { [sbi]: { amountPaise: 5000, capturedAtMs: new Date(2026, 11, 6, 20).getTime(), reliable: false } });
});

await test('a missing funding account is handed over as none; an archived one is still checked', async () => {
  const { db, sbi, bob } = await setup();
  const a = await createPlan(db, 'u1', input(sbi), NOW);
  await createPlan(db, 'u1', input(bob, { name: 'Bob plan' }), NOW);
  await setAccountArchived(db, 'u1', bob, true);
  await db.runAsync('DELETE FROM account_profiles WHERE id = ?', sbi);
  const m = await buildMirror(db, 'u1', NOW, INR);
  assert.deepEqual(m.plans.map((p) => [p.name, p.accountId]).sort(), [['Bob plan', bob], ['Flexi Cap', null]]);
  assert.equal(m.plans.find((p) => p.id === a.id)!.accountLabel, '');
});

await test('options, staleness and money format travel with the copy; the guest is owner ""', async () => {
  const { db, sbi } = await setup(null);
  await createPlan(db, null, input(sbi), NOW);
  await setStaleHours(db, 24);
  await setNotifyPref(db, 'advanceReminder', true);
  await setNotifyPref(db, 'unknownAlert', false);
  const m = await buildMirror(db, null, NOW, CURRENCIES.find((c) => c.code === 'EUR')!);
  assert.equal(m.owner, '');
  assert.deepEqual(m.prefs, { staleHours: 24, unknownAlert: false, generalReminder: false, advanceReminder: true, money: { symbol: '€', groupSeparator: '.', indianGrouping: false } });
  assert.deepEqual((await buildMirror(db, null, NOW, INR)).prefs.money, { symbol: '₹', groupSeparator: ',', indianGrouping: true });
});

await test('the copy feeds the rules directly: a low balance on a plan day gives the spec\'s alert', async () => {
  const { db, sbi } = await setup();
  await recordBalance(db, 'u1', sbi, 1000, { now: NOW });
  const plan = await createPlan(db, 'u1', input(sbi, { name: 'HDFC Flexi Cap' }), NOW);
  const m: InvestMirror = JSON.parse(JSON.stringify(await buildMirror(db, 'u1', NOW, INR)));
  const r = evaluateDue({ ...m, due: [{ planId: plan.id, date: '2026-12-07', kind: 'check' }], nowMs: new Date(2026, 11, 7, 8, 0).getTime() });
  assert.equal(r.notifications.length, 1);
  assert.match(r.notifications[0].body, /insufficient for your ₹20 daily SIP \(HDFC Flexi Cap\) today\. Please maintain at least ₹20/);
});

await test('merging accounts moves the plan to the surviving account in the copy', async () => {
  const { db, sbi, bob } = await setup();
  await createPlan(db, 'u1', input(sbi), NOW);
  await mergeAccounts(db, 'u1', sbi, bob);
  assert.equal((await buildMirror(db, 'u1', NOW, INR)).plans[0].accountId, bob);
});

// ───────────────────────── keeping it current ─────────────────────────

function fakePort() {
  const port = { owner: null as string | null, copies: [] as InvestMirror[], ok: true,
    replace(json: string) { if (!port.ok) return false; const m = JSON.parse(json) as InvestMirror; port.copies.push(m); port.owner = m.owner; return Promise.resolve(true); },
    ownerFn() { return port.owner; } };
  return { port, adapter: { replace: (j: string) => port.replace(j), owner: () => port.owner } };
}

await test('a claim hands over this person\'s plans; an unclaimed change for someone else never replaces them', async () => {
  const { db, sbi } = await setup();
  const { port, adapter } = fakePort();
  const off = installInvestmentAlarmSync({ port: adapter, getDb: () => db });
  try {
    assert.equal(await syncInvestmentAlarmsNow('u2', false, NOW), 'skipped_owner', 'nothing is owned yet: a background change cannot claim');
    assert.equal(await syncInvestmentAlarmsNow('u1', true, NOW), 'synced');
    assert.equal(port.owner, 'u1');
    assert.equal(await syncInvestmentAlarmsNow('u2', false, NOW), 'skipped_owner');
    assert.equal(port.copies.length, 1);
    await createPlan(db, 'u1', input(sbi), NOW);
    await flushInvestmentAlarmSync();
    assert.equal(port.copies.length, 2, 'a plan change refreshes the owner\'s copy');
    assert.equal(port.copies.at(-1)!.plans.length, 1);
  } finally { off(); }
});

await test('balance, archive and merge changes refresh the copy; bursts are coalesced', async () => {
  const { db, sbi, bob } = await setup();
  const { port, adapter } = fakePort();
  const off = installInvestmentAlarmSync({ port: adapter, getDb: () => db });
  try {
    await syncInvestmentAlarmsNow('u1', true, NOW);
    const plan = await createPlan(db, 'u1', input(sbi), NOW);
    await recordBalance(db, 'u1', sbi, 1000, { now: NOW });
    await recordBalance(db, 'u1', sbi, 2000, { now: NOW });
    await updatePlan(db, 'u1', plan.id, input(sbi, { amount_paise: 5000 }), NOW);
    await flushInvestmentAlarmSync();
    assert.equal(port.copies.length, 2, 'four changes in a row: one hand-over');
    assert.equal(port.copies.at(-1)!.plans[0].amountPaise, 5000);
    await setAccountArchived(db, 'u1', bob, true);
    await flushInvestmentAlarmSync();
    await mergeAccounts(db, 'u1', sbi, bob);
    await flushInvestmentAlarmSync();
    assert.equal(port.copies.length, 4);
    await pausePlan(db, 'u1', plan.id, NOW);
    await flushInvestmentAlarmSync();
    assert.deepEqual(port.copies.at(-1)!.plans, [], 'pausing removes the plan, so its alarm goes');
  } finally { off(); }
});

await test('a claim wins over a queued unclaimed request for the same person', async () => {
  const { db } = await setup();
  const { port, adapter } = fakePort();
  const off = installInvestmentAlarmSync({ port: adapter, getDb: () => db });
  try {
    requestInvestmentAlarmSync('u1', true);
    requestInvestmentAlarmSync('u1', false);
    await flushInvestmentAlarmSync();
    assert.equal(port.owner, 'u1');
  } finally { off(); }
});

await test('failures never throw into a save; no native module means nothing to do', async () => {
  const { db, sbi } = await setup();
  const { port, adapter } = fakePort();
  const off = installInvestmentAlarmSync({ port: adapter, getDb: () => db });
  port.ok = false;
  try {
    assert.equal(await syncInvestmentAlarmsNow('u1', true, NOW), 'failed');
    const broken = installInvestmentAlarmSync({ port: adapter, getDb: () => { throw new Error('db closed'); } });
    assert.equal(await syncInvestmentAlarmsNow('u1', true, NOW), 'failed');
    broken();
    const none = installInvestmentAlarmSync({ port: null, getDb: () => db });
    assert.equal(await syncInvestmentAlarmsNow('u1', true, NOW), 'unavailable');
    await createPlan(db, 'u1', input(sbi), NOW); // saving still works
    none();
  } finally { off(); }
});

await test('the saved currency is used even in a background task', async () => {
  const { db, sbi } = await setup();
  await createPlan(db, 'u1', input(sbi), NOW);
  const { port, adapter } = fakePort();
  const off = installInvestmentAlarmSync({ port: adapter, getDb: () => db, currencyCode: async () => 'USD' });
  try {
    await syncInvestmentAlarmsNow('u1', true, NOW);
    assert.equal(port.copies[0].prefs.money.symbol, '$');
  } finally { off(); }
});

// ───────────────────────── what the screen says ─────────────────────────

const status = (over: Partial<InvestNativeStatus> = {}): InvestNativeStatus =>
  ({ notificationsEnabled: true, exactAlarms: true, exactAlarmsAdjustable: true, ignoringBatteryOptimizations: true, nextAtMs: null, planCount: 1, ...over });

await test('reminder health lists what blocks or delays reminders, most serious first', () => {
  assert.deepEqual(reminderHealth(status(), true, true), []);
  assert.deepEqual(reminderHealth(status({ notificationsEnabled: false, exactAlarms: false, ignoringBatteryOptimizations: false }), true, true).map((i) => i.id), ['notifications', 'exact', 'battery']);
  assert.deepEqual(reminderHealth(status(), false, true).map((i) => i.id), ['notifications'], 'Android 13 permission refused');
  assert.deepEqual(reminderHealth(status({ exactAlarms: false, exactAlarmsAdjustable: false }), true, true), [], 'before Android 12 exact alarms need no permission');
  assert.deepEqual(reminderHealth(status({ ignoringBatteryOptimizations: false }), true, false), [], 'no battery advice without active plans');
  assert.ok(reminderHealth(status({ notificationsEnabled: false }), true, true)[0].serious);
});

await test('the check log never reads as "paid", and says when a notification could not be shown', () => {
  assert.equal(describeCheck({ planId: 'p', date: '2026-12-07', kind: 'check', outcome: 'sufficient', posted: false, checkedAt: 0 }), 'Balance enough: no alert');
  assert.equal(describeCheck({ planId: 'p', date: '2026-12-07', kind: 'check', outcome: 'low', posted: true, checkedAt: 0 }), 'Balance may be too low: alerted');
  assert.equal(describeCheck({ planId: 'p', date: '2026-12-07', kind: 'advance', outcome: 'low', posted: false, checkedAt: 0 }), 'Balance may be too low: alerted (day before) (not shown: notifications were off)');
  assert.equal(describeCheck({ planId: 'p', date: '2026-12-07', kind: 'check', outcome: 'covered', posted: false, checkedAt: 0 }), 'Included in an earlier alert');
  for (const outcome of ['low', 'sufficient', 'ok', 'unknown', 'unknown_silent', 'reminder', 'confirm', 'covered']) {
    assert.doesNotMatch(describeCheck({ planId: 'p', date: 'd', kind: 'check', outcome, posted: true, checkedAt: 0 }), /paid|invested|complete/i);
  }
});

await test('plan cards: balance status for the next date by the alarm\'s own rules', async () => {
  const { db, sbi, bob } = await setup();
  const money = { symbol: '₹', groupSeparator: ',', indianGrouping: true };
  const a = await createPlan(db, 'u1', input(sbi, { buffer_paise: 3000 }), NOW);
  await createPlan(db, 'u1', input(sbi, { name: 'Monthly', frequency: 'monthly', day_of_month: 7, amount_paise: 50000 }), NOW);
  const r = await createPlan(db, 'u1', input(bob, { name: 'Reminder', check_mode: 'reminder' }), NOW);
  const views = await listPlanViews(db, 'u1', NOW);
  const va = views.find((v) => v.plan.id === a.id)!;
  const bal = (rupees: number, hoursAgo = 1, reliable: 0 | 1 = 1) => ({ amount_paise: rupees * 100, captured_at: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(), reliable });
  assert.deepEqual(balanceLineFor(va, views, bal(100), 48, money, NOW), { state: 'low', text: 'Balance ₹100 may be too low · needs ₹550 (₹520 + ₹30 buffer) for 2 plans' });
  assert.deepEqual(balanceLineFor(va, views, bal(550), 48, money, NOW), { state: 'enough', text: 'Balance ₹550 covers ₹550 (₹520 + ₹30 buffer) for 2 plans' });
  assert.equal(balanceLineFor(va, views, bal(9999, 72), 48, money, NOW)!.state, 'unknown', 'stale: no verdict');
  assert.equal(balanceLineFor(va, views, bal(9999, 1, 0), 48, money, NOW)!.state, 'unknown', 'unreliable: no verdict');
  assert.deepEqual(balanceLineFor(va, views, null, 48, money, NOW), { state: 'unknown', text: 'Balance not set · needs ₹550 (₹520 + ₹30 buffer) for 2 plans' });
  assert.equal(balanceLineFor(views.find((v) => v.plan.id === r.id)!, views, null, 48, money, NOW)!.state, 'not_checked');
  // Tomorrow only the daily plan is due: no monthly amount.
  const later = new Date(2026, 11, 7, 9, 0);
  const tomorrowViews = await listPlanViews(db, 'u1', later);
  assert.equal(balanceLineFor(tomorrowViews.find((v) => v.plan.id === a.id)!, tomorrowViews, bal(100), 48, money, later)!.text, 'Balance ₹100 covers ₹50 (₹20 + ₹30 buffer)');
});

// ───────────────────────── link and Android wiring ─────────────────────────

await test('a reminder opens the Investments page and nothing else', () => {
  assert.deepEqual(parseReviewLink('velnora://investments'), { kind: 'investments' });
  assert.deepEqual(parseReviewLink('velnora://investments/'), { kind: 'investments' });
  assert.equal(parseReviewLink('velnora://investments/abc'), null);
  assert.equal(parseReviewLink('velnora://investmentsx'), null);
});

const root = new URL('../../../', import.meta.url);
const kotlinDir = new URL('modules/velnora-sms/android/src/main/java/com/velnora/sms/', root);

await test('Android: exact alarms are requested the allowed way, and the receiver re-arms on every system change', () => {
  const plugin = readFileSync(new URL('plugins/withVelnoraSms.js', root), 'utf8');
  assert.match(plugin, /'android\.permission\.SCHEDULE_EXACT_ALARM'/);
  assert.doesNotMatch(plugin, /USE_EXACT_ALARM'/, 'USE_EXACT_ALARM is for alarm-clock apps only');
  const block = plugin.slice(plugin.indexOf("if (!mainApplication.receiver.some((item) => item.$['android:name'] === INVEST_RECEIVER_NAME))"));
  assert.match(block, /'android:exported': 'false'/);
  for (const action of ['BOOT_COMPLETED', 'MY_PACKAGE_REPLACED', 'TIMEZONE_CHANGED', 'TIME_SET', 'SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED']) assert.match(block, new RegExp(action));
  const receiver = readFileSync(new URL('VelnoraInvestReceiver.kt', kotlinDir), 'utf8');
  for (const a of ['ACTION_FIRE', 'ACTION_BOOT_COMPLETED', 'ACTION_MY_PACKAGE_REPLACED', 'ACTION_TIMEZONE_CHANGED', 'ACTION_TIME_CHANGED', 'SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED']) assert.match(receiver, new RegExp(a));
  const alarms = readFileSync(new URL('VelnoraInvestAlarms.kt', kotlinDir), 'utf8');
  assert.match(alarms, /setExactAndAllowWhileIdle/);
  assert.match(alarms, /setAndAllowWhileIdle/, 'inexact fallback when exact alarms are refused');
});

await test('native code never opens Velnora\'s own database (two SQLite copies in one process can corrupt it)', () => {
  const files = readdirSync(kotlinDir).filter((f) => f.endsWith('.kt'));
  assert.ok(files.length > 10);
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, kotlinDir), 'utf8'), /"velnora\.db"|SQLite\/velnora|expo-sqlite/, f);
  assert.match(readFileSync(new URL('VelnoraInvestStore.kt', kotlinDir), 'utf8'), /"velnora_invest_alarms\.db"/);
});

await test('the Kotlin rules carry every message the TypeScript rules can produce', () => {
  const kt = readFileSync(new URL('VelnoraInvestRules.kt', kotlinDir), 'utf8');
  for (const phrase of ['balance may be too low', 'may be insufficient for', 'Please maintain at least', 'safety buffer', "Couldn't verify your", "couldn't be verified", 'is saved in Velnora', 'no bank account to check',
    'This is a reminder only', "Velnora doesn't make the payment", 'Check your bank balance', 'Update the balance in Velnora so it can check for you', 'covers it']) {
    assert.ok(kt.includes(phrase), phrase);
  }
});

console.log(`\n${passed} reminder tests passed`);
