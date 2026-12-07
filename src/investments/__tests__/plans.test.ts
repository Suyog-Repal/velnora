/**
 * Investment plans (local only): validation, create / edit / pause / resume / archive / restore / delete, history,
 * funding-account edge cases, atomic writes, the v13 migration, and the guard that no investment data ever reaches the
 * sync queue or the backend. All plans, banks and amounts are invented.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { getCurrentSchemaVersion, runMigrations } from '../../db/migrations.ts';
import { MIGRATIONS } from '../../db/schema.ts';
import type { IDatabase } from '../../db/types.ts';
import { createAccount, mergeAccounts, setAccountArchived } from '../../services/accountService.ts';
import { deleteUserLocalData } from '../../services/localDataService.ts';
import {
  PlanError, archivePlan, createPlan, deletePlan, getPauses, getPlan, getPlanEvents, listPlanViews, listPlans, onPlansChanged, pausePlan, planState, planView,
  restorePlan, resumePlan, updatePlan, validatePlanInput,
} from '../planService.ts';
import type { PlanInput } from '../types.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const fresh = async () => { const db = new NodeSqliteAdapter(); await runMigrations(db); return db as unknown as IDatabase; };
const NOW = new Date(2026, 11, 7, 7, 0, 0); // Monday 7 Dec 2026, 07:00 local
const at = (day: number, h = 9) => new Date(2026, 11, day, h, 0, 0);

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  name: 'HDFC Flexi Cap', investment_type: 'mutual_fund', platform: 'phonepe', amount_paise: 2000, frequency: 'daily',
  start_date: '2026-12-01', reminder_time: '08:00', funding_account_id: 'acct', check_mode: 'smart', ...over,
});

async function setup(scope: string | null = 'u1') {
  const db = await fresh();
  const sbi = await createAccount(db, scope, { bankKey: 'sbi', last4: '1234' });
  const bob = await createAccount(db, scope, { bankKey: 'bob', last4: '5678' });
  return { db, sbi, bob, scope };
}

// ───────────────────────── migration ─────────────────────────

await test('a fresh database has the plan tables (v13), none of them syncable', async () => {
  const db = await fresh();
  assert.ok(await getCurrentSchemaVersion(db) >= 13);
  for (const table of ['investment_plans', 'investment_plan_events', 'investment_plan_pauses']) {
    const cols = (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);
    assert.ok(cols.length > 0, table);
    assert.ok(!cols.includes('sync_status'), `${table} has no sync column`);
    assert.ok(cols.includes('user_id'), `${table} is scoped to its owner`);
  }
});

await test('upgrading a populated v12 database adds the plan tables and keeps everything else', async () => {
  const db = new NodeSqliteAdapter() as unknown as IDatabase;
  await db.execAsync('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 12)) { await db.execAsync(m.up); await db.runAsync('INSERT INTO schema_migrations VALUES (?, ?)', m.version, 'x'); }
  await db.runAsync(`INSERT INTO account_profiles (id, user_id, bank_name, last4, status, created_at, updated_at) VALUES ('p1', 'u1', 'SBI', '1234', 'confirmed', 'x', 'x')`);
  await db.runAsync(`INSERT INTO account_balance_snapshots (id, user_id, account_id, amount_paise, captured_at, source, reliable, created_at) VALUES ('s1', 'u1', 'p1', 500, 'x', 'manual', 1, 'x')`);
  assert.equal(await runMigrations(db), MIGRATIONS.length - 12);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM account_balance_snapshots'))!.n, 1);
  assert.deepEqual(await listPlans(db, 'u1'), []);
});

await test('the database itself refuses inconsistent plans', async () => {
  const { db, sbi } = await setup();
  const insert = (frequency: string, weekday: number | null, dom: number | null, end: string | null = null, amount = 100) => db.runAsync(
    `INSERT INTO investment_plans (id, user_id, name, platform, amount_paise, frequency, weekday, day_of_month, start_date, end_date, reminder_time, funding_account_id, created_at, updated_at)
     VALUES (?, 'u1', 'x', 'groww', ?, ?, ?, ?, '2026-12-01', ?, '08:00', ?, 'x', 'x')`, `p-${Math.random()}`, amount, frequency, weekday, dom, end, sbi);
  await assert.rejects(insert('weekly', null, null), 'weekly needs a weekday');
  await assert.rejects(insert('monthly', null, null), 'monthly needs a day');
  await assert.rejects(insert('daily', 1, null), 'daily has no weekday');
  await assert.rejects(insert('monthly', null, 32), 'day 32 does not exist');
  await assert.rejects(insert('daily', null, null, '2026-11-30'), 'end before start');
  await assert.rejects(insert('daily', null, null, null, 0), 'zero amount');
  await insert('monthly', null, 31);
});

// ───────────────────────── validation ─────────────────────────

await test('validation explains each problem and normalises the rest', () => {
  const bad: [Partial<PlanInput>, RegExp][] = [
    [{ name: '  ' }, /name/], [{ name: 'x'.repeat(81) }, /under 80/], [{ investment_type: 'stock' }, /investment type/], [{ investment_type: 'crypto' as never }, /investment type/],
    [{ platform: 'zerodha' as never }, /platform/], [{ platform: 'other', platform_name: ' ' }, /platform name/], [{ amount_paise: 0 }, /amount/], [{ amount_paise: 12.5 }, /amount/],
    [{ amount_paise: 1_000_000_001 }, /too large/], [{ buffer_paise: -1 }, /buffer/], [{ frequency: 'weekly' }, /day of the week/], [{ frequency: 'weekly', weekday: 7 }, /day of the week/],
    [{ frequency: 'monthly', day_of_month: 0 }, /day of the month/], [{ frequency: 'yearly' as never }, /how often/], [{ start_date: '2026-02-30' }, /start date/],
    [{ end_date: '2026-11-30' }, /on or after/], [{ end_date: 'soon' }, /end date/], [{ reminder_time: '8:00' }, /reminder time/], [{ funding_account_id: null }, /bank account/],
    [{ check_mode: 'auto' as never }, /remind you/], [{ notes: 'x'.repeat(501) }, /notes/],
  ];
  for (const [over, message] of bad) assert.throws(() => validatePlanInput(input(over)), (e: Error) => e instanceof PlanError && message.test(e.message), JSON.stringify(over));
  const ok = validatePlanInput(input({ name: '  HDFC   Flexi  Cap ', frequency: 'weekly', weekday: 1, day_of_month: 9, notes: '  ', platform: 'other', platform_name: ' Kuvera ' }));
  assert.deepEqual([ok.name, ok.weekday, ok.day_of_month, ok.notes, ok.platform_name, ok.buffer_paise, ok.end_date], ['HDFC Flexi Cap', 1, null, null, 'Kuvera', 0, null]);
  assert.equal(validatePlanInput(input({ platform: 'groww', platform_name: 'ignored' })).platform_name, null, 'a named platform ignores the free-text name');
});

// ───────────────────────── lifecycle ─────────────────────────

await test('creating a plan stores it with its funding account, a history event and the next reminder', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi, buffer_paise: 3000 }), NOW);
  assert.deepEqual([plan.status, plan.funding_account_id, plan.buffer_paise, plan.platform], ['active', sbi, 3000, 'phonepe']);
  const events = await getPlanEvents(db, 'u1', plan.id);
  assert.deepEqual(events.map((e) => [e.kind, e.effective_date]), [['created', '2026-12-07']]);
  assert.equal(JSON.parse(events[0].snapshot).amount_paise, 2000);
  const view = await planView(db, 'u1', plan, NOW);
  assert.deepEqual([view.state, view.funding, view.next!.date, view.next!.at.getHours()], ['active', 'ok', '2026-12-07', 8]);
});

await test('the funding account must be this person\'s, exist, and (when newly chosen) not be archived', async () => {
  const { db, sbi, bob } = await setup();
  const theirs = await createAccount(db, 'u2', { bankKey: 'hdfc', last4: '1111' });
  await assert.rejects(createPlan(db, 'u1', input({ funding_account_id: theirs }), NOW), /no longer exists/);
  await assert.rejects(createPlan(db, 'u1', input({ funding_account_id: 'nope' }), NOW), /no longer exists/);
  await setAccountArchived(db, 'u1', bob, true);
  await assert.rejects(createPlan(db, 'u1', input({ funding_account_id: bob }), NOW), /archived/);
  // A plan already funded from an account that is archived later keeps it on edit, but cannot switch to another archived one.
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await setAccountArchived(db, 'u1', sbi, true);
  await updatePlan(db, 'u1', plan.id, input({ funding_account_id: sbi, amount_paise: 5000 }), NOW);
  assert.equal((await planView(db, 'u1', (await getPlan(db, 'u1', plan.id))!, NOW)).funding, 'archived');
  await assert.rejects(updatePlan(db, 'u1', plan.id, input({ funding_account_id: bob }), NOW), /archived/);
});

await test('a failed write leaves nothing behind (plan and history are one transaction)', async () => {
  const { db } = await setup();
  await assert.rejects(createPlan(db, 'u1', input({ funding_account_id: 'missing' }), NOW));
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM investment_plans'))!.n, 0);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM investment_plan_events'))!.n, 0);
});

await test('editing keeps the earlier version in history; changing the funding account does not rewrite the past', async () => {
  const { db, sbi, bob } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await updatePlan(db, 'u1', plan.id, input({ funding_account_id: bob, amount_paise: 50000, frequency: 'monthly', day_of_month: 5, platform: 'groww' }), at(8));
  const now = (await getPlan(db, 'u1', plan.id))!;
  assert.deepEqual([now.funding_account_id, now.amount_paise, now.frequency, now.day_of_month, now.weekday, now.status], [bob, 50000, 'monthly', 5, null, 'active']);
  const events = await getPlanEvents(db, 'u1', plan.id);
  assert.deepEqual(events.map((e) => e.kind), ['edited', 'created']);
  const original = JSON.parse(events[1].snapshot);
  assert.deepEqual([original.funding_account_id, original.amount_paise, original.platform], [sbi, 2000, 'phonepe'], 'the created snapshot still says SBI, ₹20, PhonePe');
});

await test('pause stops reminders from today; resume restarts them; past dates and history stay', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await pausePlan(db, 'u1', plan.id, at(9));
  let view = await planView(db, 'u1', (await getPlan(db, 'u1', plan.id))!, at(10));
  assert.deepEqual([view.state, view.next], ['paused', null]);
  assert.deepEqual(await getPauses(db, 'u1', plan.id), [{ paused_from: '2026-12-09', resumed_on: null }]);
  await assert.rejects(pausePlan(db, 'u1', plan.id, at(10)), /active plan/);
  await resumePlan(db, 'u1', plan.id, at(12, 7));
  view = await planView(db, 'u1', (await getPlan(db, 'u1', plan.id))!, at(12, 7));
  assert.deepEqual([view.state, view.next!.date], ['active', '2026-12-12']);
  assert.deepEqual(await getPauses(db, 'u1', plan.id), [{ paused_from: '2026-12-09', resumed_on: '2026-12-12' }]);
  await assert.rejects(resumePlan(db, 'u1', plan.id, at(13)), /paused plan/);
  assert.deepEqual((await getPlanEvents(db, 'u1', plan.id)).map((e) => e.kind), ['resumed', 'paused', 'created']);
});

await test('archive hides a plan and stops reminders; restore brings it back paused, never firing by surprise', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await archivePlan(db, 'u1', plan.id, at(8));
  assert.deepEqual(await listPlans(db, 'u1'), []);
  assert.equal((await listPlans(db, 'u1', { includeArchived: true })).length, 1);
  await assert.rejects(updatePlan(db, 'u1', plan.id, input({ funding_account_id: sbi }), at(8)), /Restore/);
  await assert.rejects(archivePlan(db, 'u1', plan.id, at(8)), /already archived/);
  const restored = await restorePlan(db, 'u1', plan.id, at(9));
  assert.deepEqual([restored.status, restored.archived_at], ['paused', null]);
  assert.equal((await planView(db, 'u1', restored, at(9))).next, null);
  await resumePlan(db, 'u1', plan.id, at(10, 7));
  assert.equal((await planView(db, 'u1', (await getPlan(db, 'u1', plan.id))!, at(10, 7))).next!.date, '2026-12-10');
});

await test('delete hides the plan everywhere but keeps its history', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await deletePlan(db, 'u1', plan.id, at(8));
  assert.equal(await getPlan(db, 'u1', plan.id), null);
  assert.deepEqual(await listPlans(db, 'u1', { includeArchived: true }), []);
  assert.deepEqual((await getPlanEvents(db, 'u1', plan.id)).map((e) => e.kind), ['deleted', 'created']);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM investment_plans WHERE id = ?', plan.id))!.n, 1, 'the row is kept');
  await assert.rejects(resumePlan(db, 'u1', plan.id, at(9)), /not found/);
});

await test('a plan whose end date has passed reads as completed and has no next reminder', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi, end_date: '2026-12-06' }), NOW);
  const view = await planView(db, 'u1', plan, NOW);
  assert.deepEqual([view.state, view.next], ['completed', null]);
  assert.equal(planState({ ...plan, end_date: null }, '2026-12-07'), 'active');
});

await test('missing and merged funding accounts are handled without losing the plan', async () => {
  const { db, sbi, bob } = await setup();
  const a = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  const b = await createPlan(db, 'u1', input({ name: 'Groww SIP', funding_account_id: bob, frequency: 'monthly', day_of_month: 5 }), NOW);
  await mergeAccounts(db, 'u1', sbi, bob);
  assert.equal((await getPlan(db, 'u1', a.id))!.funding_account_id, bob, 'a plan follows its account into the merge');
  await db.runAsync('DELETE FROM account_profiles WHERE id = ?', bob); // e.g. local data cleanup
  const views = await listPlanViews(db, 'u1', NOW);
  assert.deepEqual(views.map((v) => [v.plan.id, v.funding, v.plan.funding_account_id]), [[a.id, 'missing', null], [b.id, 'missing', null]]);
});

await test('plans are private to their owner, guest plans included', async () => {
  const one = await setup('u1');
  const plan = await createPlan(one.db, 'u1', input({ funding_account_id: one.sbi }), NOW);
  assert.equal(await getPlan(one.db, 'u2', plan.id), null);
  assert.equal(await getPlan(one.db, null, plan.id), null);
  await assert.rejects(pausePlan(one.db, 'u2', plan.id, NOW), /not found/);
  const guest = await setup(null);
  const g = await createPlan(guest.db, null, input({ funding_account_id: guest.sbi }), NOW);
  assert.equal((await listPlans(guest.db, null)).length, 1);
  assert.equal(await getPlan(guest.db, 'u1', g.id), null);
});

await test('listeners hear about every change (the reminder engine re-syncs from them)', async () => {
  const { db, sbi } = await setup();
  const heard: (string | null)[] = [];
  const off = onPlansChanged((scope) => heard.push(scope));
  onPlansChanged(() => { throw new Error('a broken listener never breaks a save'); });
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await updatePlan(db, 'u1', plan.id, input({ funding_account_id: sbi, amount_paise: 3000 }), NOW);
  await pausePlan(db, 'u1', plan.id, NOW); await resumePlan(db, 'u1', plan.id, NOW);
  await archivePlan(db, 'u1', plan.id, NOW); await restorePlan(db, 'u1', plan.id, NOW); await deletePlan(db, 'u1', plan.id, NOW);
  off();
  await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  assert.equal(heard.length, 7);
});

await test('deleting a person\'s local data removes their plans, history and pauses, and nobody else\'s', async () => {
  const { db, sbi } = await setup('u1');
  const other = await createAccount(db, 'u2', { bankKey: 'sbi', last4: '9999' });
  const mine = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await pausePlan(db, 'u1', mine.id, NOW);
  const theirs = await createPlan(db, 'u2', input({ funding_account_id: other }), NOW);
  await deleteUserLocalData('u1', db);
  for (const table of ['investment_plans', 'investment_plan_events', 'investment_plan_pauses']) {
    assert.equal((await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = 'u1'`))!.n, 0, table);
  }
  assert.ok(await getPlan(db, 'u2', theirs.id));
});

// ───────────────────────── local only ─────────────────────────

const walk = (dir: URL): string[] => readdirSync(dir).flatMap((name) => {
  const url = new URL(name, dir);
  return statSync(url).isDirectory() ? walk(new URL(`${name}/`, dir)) : [url.pathname];
});

await test('investment data never reaches the sync queue, the sync vocabulary or the backend', async () => {
  const { db, sbi } = await setup();
  const plan = await createPlan(db, 'u1', input({ funding_account_id: sbi }), NOW);
  await updatePlan(db, 'u1', plan.id, input({ funding_account_id: sbi, amount_paise: 9000 }), NOW);
  await pausePlan(db, 'u1', plan.id, NOW); await resumePlan(db, 'u1', plan.id, NOW);
  await archivePlan(db, 'u1', plan.id, NOW); await restorePlan(db, 'u1', plan.id, NOW); await deletePlan(db, 'u1', plan.id, NOW);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_queue'))!.n, 0, 'nothing was queued');

  const types = readFileSync(new URL('../../db/types.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(/export type SyncEntityType = ([^;]+);/.exec(types)![1], /invest|plan/i, 'no investment entity type');
  const schema = readFileSync(new URL('../../db/schema.ts', import.meta.url), 'utf8');
  for (const m of schema.matchAll(/entity_type TEXT NOT NULL CHECK\(entity_type IN \(([^)]*)\)\)/g)) assert.doesNotMatch(m[1], /invest|plan/i, 'no investment entity in the queue constraint');
  for (const name of ['syncEngine.ts', 'syncApi.ts']) {
    assert.doesNotMatch(readFileSync(new URL(`../../services/${name}`, import.meta.url), 'utf8'), /investment_|invest/i, `${name} knows nothing about investments`);
  }
  const moduleFiles = walk(new URL('../', import.meta.url)).filter((f) => (f.endsWith('.ts') || f.endsWith('.tsx')) && !f.includes('/__tests__/'));
  assert.ok(moduleFiles.length >= 3, 'the module scan found its files');
  for (const file of moduleFiles) {
    const text = readFileSync(new URL(`file://${file}`), 'utf8');
    assert.doesNotMatch(text, /SyncQueueRepository|\.enqueue\(|sync_queue|syncPending|apiClient|fetch\(/, `${file} must stay local`);
  }
  const backendFiles = walk(new URL('../../../backend/app/', import.meta.url)).filter((f) => f.endsWith('.py'));
  assert.ok(backendFiles.length >= 5, 'the backend scan found its files');
  for (const file of backendFiles) {
    assert.doesNotMatch(readFileSync(new URL(`file://${file}`), 'utf8'), /investment_plan|investment_transaction|balance_snapshot/i, `${file} must not know investment tables`);
  }
});

console.log(`\n${passed} plan tests passed`);
