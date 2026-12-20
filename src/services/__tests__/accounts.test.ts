/**
 * Accounts foundation (local only): migration v12, the bank registry, bundled logo map, balance snapshots and their
 * freshness, SMS balance capture through the real parser and ingest path, and the guarantee that none of it reaches the
 * sync queue. All banks' account numbers, balances and people are invented.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { getCurrentSchemaVersion, runMigrations } from '../../db/migrations.ts';
import { MIGRATIONS } from '../../db/schema.ts';
import { setCustomDatabase } from '../../db/database.ts';
import type { IDatabase, Session } from '../../db/types.ts';
import { parseSmsTransaction, type SmsReceivedPayload } from '../../../transactionParser.ts';
import { BANKS, PICKABLE_BANKS, bankByKey, bankIdentity, bankKeyFromSender, colorFor, monogramFor, resolveBankKey } from '../bankRegistry.ts';
import {
  DEFAULT_STALE_HOURS, balanceFreshness, balanceHistory, balanceStatus, captureSmsBalance, deleteManualBalance, getStaleHours, latestBalance,
  parseBalanceInput, recordBalance, relativeAge, smsBalanceCandidate,
} from '../accountBalanceService.ts';
import { accountLabel, accountsTotal, createAccount, deleteArchivedAccount, listAccounts, mergeAccounts, recordAccountEvidence, setAccountArchived, updateAccount } from '../accountService.ts';
import { deleteUserLocalData } from '../localDataService.ts';
import { setTransactionServiceAdapter } from '../transactionService.ts';
import { processIncomingSms } from '../smsIntegrationService.ts';

let passed = 0;
const test = async (name: string, fn: () => Promise<void> | void) => { await fn(); passed += 1; console.log(`✓ ${name}`); };
const fresh = async () => { const db = new NodeSqliteAdapter(); await runMigrations(db); return db as unknown as IDatabase; };
const NOW = new Date('2026-12-07T10:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const queueCount = async (db: IDatabase) => (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM sync_queue'))!.n;
const columns = async (db: IDatabase, table: string) => (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name);

// ───────────────────────── migration ─────────────────────────

await test('a fresh database includes version 12 with the accounts foundation', async () => {
  const db = await fresh();
  assert.ok((await getCurrentSchemaVersion(db)) >= 12);
  const cols = await columns(db, 'account_profiles');
  assert.ok(cols.includes('bank_key') && cols.includes('archived_at') && cols.includes('label'));
  assert.deepEqual(await columns(db, 'account_balance_snapshots'), ['id', 'user_id', 'account_id', 'amount_paise', 'captured_at', 'source', 'reliable', 'source_ref', 'created_at']);
  assert.ok(!(await columns(db, 'account_balance_snapshots')).includes('sync_status'), 'balances are local only: no sync column');
});

await test('upgrading a populated v11 database keeps every account and transaction', async () => {
  const db = new NodeSqliteAdapter() as unknown as IDatabase;
  await db.execAsync('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 11)) { await db.execAsync(m.up); await db.runAsync('INSERT INTO schema_migrations VALUES (?, ?)', m.version, 'x'); }
  await db.runAsync(`INSERT INTO account_profiles (id, user_id, bank_name, last4, label, status, created_at, updated_at) VALUES ('p1', 'u1', 'SBI', '1234', 'Salary', 'confirmed', 'x', 'x')`);
  await db.runAsync(`INSERT INTO transactions (id, user_id, amount, amount_paise, direction, counterparty, category, transaction_date, source, sync_status, created_at, updated_at, bank_name, account_last4)
    VALUES ('t1', 'u1', 450, 45000, 'expense', 'Shop', 'Food', '2026-12-01T10:00:00.000Z', 'sms', 'synced', 'x', 'x', 'SBI', '1234')`);
  assert.equal(await runMigrations(db), MIGRATIONS.filter((x) => x.version > 11).length);
  const p = await db.getFirstAsync<Record<string, unknown>>('SELECT * FROM account_profiles WHERE id = ?', 'p1');
  assert.deepEqual([p!.bank_name, p!.last4, p!.label, p!.status, p!.bank_key, p!.archived_at], ['SBI', '1234', 'Salary', 'confirmed', null, null]);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))!.n, 1);
  assert.equal((await listAccounts(db, 'u1', NOW))[0].balance, null, 'no balance is invented for an existing account');
});

await test('a migration that fails leaves the schema and its version untouched (version row is in the same transaction)', async () => {
  const db = new NodeSqliteAdapter() as unknown as IDatabase;
  await db.execAsync('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const m of MIGRATIONS.filter((x) => x.version <= 11)) { await db.execAsync(m.up); await db.runAsync('INSERT INTO schema_migrations VALUES (?, ?)', m.version, 'x'); }
  await db.execAsync('ALTER TABLE account_profiles ADD COLUMN bank_key TEXT'); // makes v12's first statement fail
  await assert.rejects(runMigrations(db));
  assert.equal(await getCurrentSchemaVersion(db), 11);
  assert.ok(!(await columns(db, 'account_profiles')).includes('archived_at'), 'nothing from v12 was kept');
});

// ───────────────────────── bank registry ─────────────────────────

const REQUIRED = ['sbi', 'bob', 'hdfc', 'icici', 'axis', 'kotak', 'pnb', 'canara', 'union', 'boi', 'indian', 'idbi', 'idfc', 'yes', 'indusind', 'federal', 'bandhan', 'uco', 'central', 'iob', 'ippb', 'paytm', 'au', 'generic'];

await test('the registry has every required bank plus a generic entry, with unique keys and valid colours', () => {
  assert.deepEqual(BANKS.map((b) => b.key).sort(), [...REQUIRED].sort());
  assert.equal(new Set(BANKS.map((b) => b.key)).size, BANKS.length);
  for (const b of BANKS) assert.match(b.color, /^#[0-9A-F]{6}$/i, b.key);
  assert.equal(PICKABLE_BANKS.length, REQUIRED.length - 1);
  assert.ok(!PICKABLE_BANKS.some((b) => b.key === 'generic'));
});

await test('every bank name the SMS parser writes resolves to its registry entry', () => {
  const cases: [string, string][] = [
    ['AX-HDFCBK-S', 'hdfc'], ['VM-SBIINB', 'sbi'], ['JD-ICICIB', 'icici'], ['AD-AXISBK', 'axis'], ['VK-KOTAKB', 'kotak'], ['BZ-PNBSMS', 'pnb'],
    ['AX-BOBTXN', 'bob'], ['VM-CANBNK', 'canara'], ['JD-IDFCFB', 'idfc'], ['AD-YESBNK', 'yes'], ['VM-UNIONB', 'union'], ['JD-INDUSB', 'indusind'], ['AX-FEDBNK', 'federal'],
  ];
  for (const [sender, key] of cases) {
    const parsed = parseSmsTransaction({ sender, body: 'Rs.100.00 debited from A/c XX4321 to SHOP Ref 412345678901', receivedAt: NOW.getTime(), partCount: 1 });
    assert.ok(parsed?.bankName, sender);
    assert.equal(resolveBankKey(parsed.bankName), key, `${sender} -> ${parsed.bankName}`);
    assert.equal(bankKeyFromSender(sender), key, sender);
    assert.equal(bankByKey(key)!.ledgerName, parsed.bankName, 'accounts created from the registry use the parser\'s own name');
  }
});

await test('names resolve to the most specific bank; payment apps and unknown banks do not', () => {
  const cases: [string, string | null][] = [
    ['State Bank of India', 'sbi'], ['SBI', 'sbi'], ['Bank of India', 'boi'], ['Central Bank of India', 'central'], ['Union Bank of India', 'union'],
    ['Indian Overseas Bank', 'iob'], ['Indian Bank', 'indian'], ['BOB', 'bob'], ['bank of baroda', 'bob'], ['Kotak Mahindra Bank', 'kotak'],
    ['AU Small Finance Bank', 'au'], ['AU', 'au'], ['India Post Payments Bank', 'ippb'], ['Paytm Payments Bank', 'paytm'],
    ['Paytm', null], ['PhonePe', null], ['Groww', null], ['Saraswat Bank', null], ['', null], [null as unknown as string, null],
  ];
  for (const [name, key] of cases) assert.equal(resolveBankKey(name), key, String(name));
  assert.equal(bankKeyFromSender('VM-PAYTM'), null, 'the Paytm app is not Paytm Payments Bank');
  assert.equal(bankKeyFromSender('AD-SWIGGY'), null);
});

await test('custom banks get stable initials and a stable colour; known banks use the registry', () => {
  assert.equal(monogramFor('Saraswat Co-operative Bank Ltd'), 'SO');
  assert.equal(monogramFor('Bank of Maharashtra'), 'M');
  assert.equal(monogramFor('  '), '?');
  assert.equal(colorFor('Saraswat Bank'), colorFor('saraswat  bank'));
  assert.deepEqual(bankIdentity(null, 'State Bank of India'), { key: 'sbi', name: 'State Bank of India', monogram: 'SBI', color: bankByKey('sbi')!.color });
  assert.equal(bankIdentity('hdfc', 'SBI').key, 'hdfc', 'a chosen key wins over the stored name');
  const custom = bankIdentity(null, 'Saraswat Bank');
  assert.equal(custom.key, null); assert.equal(custom.name, 'Saraswat Bank'); assert.equal(custom.monogram, 'S');
  assert.equal(bankIdentity(null, null).name, 'Unknown bank');
});

await test('the bundled logo map matches assets/banks exactly and only uses registry keys', () => {
  const files = readdirSync(new URL('../../../assets/banks/', import.meta.url)).filter((f) => f.endsWith('.png')).map((f) => f.replace(/\.png$/, '')).sort();
  const generated = readFileSync(new URL('../../ui/bankLogoAssets.ts', import.meta.url), 'utf8');
  const mapped = [...generated.matchAll(/^\s+([a-z0-9]+): require\('\.\.\/\.\.\/assets\/banks\/\1\.png'\),$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(mapped, files, 'run `npm run bank-logos` after adding or removing a logo');
  for (const key of mapped) assert.ok(bankByKey(key), `${key}.png is not a registry key`);
});

// ───────────────────────── balances ─────────────────────────

await test('freshness: missing or unreliable is unknown, older than the threshold is stale, otherwise fresh', () => {
  assert.deepEqual(balanceFreshness(null, NOW), { state: 'unknown', ageMs: null });
  assert.equal(balanceFreshness({ captured_at: hoursAgo(1), reliable: 0 }, NOW).state, 'unknown');
  assert.equal(balanceFreshness({ captured_at: hoursAgo(47.9), reliable: 1 }, NOW, 48).state, 'fresh');
  assert.equal(balanceFreshness({ captured_at: hoursAgo(48), reliable: 1 }, NOW, 48).state, 'fresh', 'exactly at the threshold is still current');
  assert.equal(balanceFreshness({ captured_at: hoursAgo(48.01), reliable: 1 }, NOW, 48).state, 'stale');
  assert.equal(balanceFreshness({ captured_at: hoursAgo(24 * 365), reliable: 1 }, NOW).state, 'fresh', 'by default a year-old balance is still used');
  assert.equal(balanceFreshness({ captured_at: hoursAgo(30), reliable: 1 }, NOW, 24).state, 'stale', 'a custom threshold is honoured');
  assert.equal(balanceFreshness({ captured_at: new Date(NOW.getTime() + 60_000).toISOString(), reliable: 1 }, NOW).ageMs, 0, 'clock drift counts as just taken');
  assert.equal(balanceFreshness({ captured_at: 'garbage', reliable: 1 }, NOW).state, 'unknown');
  assert.ok(DEFAULT_STALE_HOURS >= 24 * 365 * 50, 'balances do not go out of date in practice');
});

await test('wording never calls an old, unverified or missing balance current', () => {
  const snap = (h: number, reliable: 0 | 1, source: 'manual' | 'sms' = 'manual') => ({ id: 's', user_id: null, account_id: 'a', amount_paise: 100, captured_at: hoursAgo(h), source, reliable, source_ref: null, created_at: hoursAgo(h) });
  assert.deepEqual([balanceStatus(null, NOW).state, balanceStatus(null, NOW).badge], ['unknown', 'Not set']);
  assert.equal(balanceStatus(snap(2, 1, 'sms'), NOW).badge, 'Current');
  assert.equal(balanceStatus(snap(2, 1, 'sms'), NOW).detail, 'From bank SMS · 2 h ago');
  assert.equal(balanceStatus(snap(72, 1), NOW, 48).badge, 'Out of date', 'the rule still works with a threshold');
  assert.equal(balanceStatus(snap(72 * 30, 1), NOW).badge, 'Current', 'by default an old stated balance stays current');
  assert.equal(balanceStatus(snap(1, 0), NOW).badge, 'Not verified');
  assert.deepEqual([relativeAge(null), relativeAge(30_000), relativeAge(12 * 60_000), relativeAge(5 * 3_600_000), relativeAge(24 * 3_600_000), relativeAge(72 * 3_600_000)],
    ['never', 'just now', '12 min ago', '5 h ago', '1 day ago', '3 days ago']);
});

await test('balance input: rupees to exact paise, minus for overdrawn, anything else rejected', () => {
  assert.equal(parseBalanceInput('12,500.50'), 1250050);
  assert.equal(parseBalanceInput(' ₹20 '), 2000);
  assert.equal(parseBalanceInput('0'), 0);
  assert.equal(parseBalanceInput('-300'), -30000);
  for (const bad of ['', 'abc', '1.234', '--5', '1e5', '12.5.0']) assert.equal(parseBalanceInput(bad), null, bad);
});

await test('recording balances: latest by when it was true, validated, scoped to the owner, de-duplicated by reference', async () => {
  const db = await fresh();
  const sbi = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  const other = await createAccount(db, 'u2', { bankKey: 'hdfc', last4: '9999' });
  await recordBalance(db, 'u1', sbi, 5000, { capturedAt: hoursAgo(1), now: NOW });
  await recordBalance(db, 'u1', sbi, 9000, { capturedAt: hoursAgo(5), now: NOW }); // entered later, but older
  assert.equal((await latestBalance(db, 'u1', sbi))!.amount_paise, 5000);
  assert.equal(await recordBalance(db, 'u1', sbi, 100, { source: 'sms', sourceRef: 'txn:1', capturedAt: hoursAgo(0.5), now: NOW }) !== null, true);
  assert.equal(await recordBalance(db, 'u1', sbi, 100, { source: 'sms', sourceRef: 'txn:1', capturedAt: hoursAgo(0.5), now: NOW }), null, 'the same message twice is one balance');
  assert.equal((await balanceHistory(db, 'u1', sbi)).length, 3);
  await assert.rejects(recordBalance(db, 'u1', other, 100, { now: NOW }), /Account not found/, 'cannot write to another person\'s account');
  assert.equal(await latestBalance(db, 'u2', sbi), null, 'cannot read another person\'s balance');
  await assert.rejects(recordBalance(db, 'u1', sbi, 1.5, { now: NOW }), /valid balance/);
  await assert.rejects(recordBalance(db, 'u1', sbi, 100, { capturedAt: new Date(NOW.getTime() + 3_600_000).toISOString(), now: NOW }), /future/);
  await assert.rejects(recordBalance(db, 'u1', sbi, 100, { capturedAt: 'nope', now: NOW }), /not valid/);
  const neg = await recordBalance(db, 'u1', sbi, -2500, { now: NOW });
  assert.equal(neg!.amount_paise, -2500, 'an overdrawn balance is allowed');
});

await test('only a balance typed by the person can be removed; message balances stay as evidence', async () => {
  const db = await fresh();
  const id = await createAccount(db, null, { bankKey: 'bob', last4: '5555' });
  const manual = await recordBalance(db, null, id, 1000, { now: NOW });
  const sms = await recordBalance(db, null, id, 2000, { source: 'sms', sourceRef: 'txn:x', now: NOW });
  await assert.rejects(deleteManualBalance(db, null, sms!.id), /entered yourself/);
  await deleteManualBalance(db, null, manual!.id);
  assert.deepEqual((await balanceHistory(db, null, id)).map((s) => s.id), [sms!.id]);
});

await test('no staleness setting: a value saved by the old setting is ignored', async () => {
  const db = await fresh();
  assert.equal(await getStaleHours(db), DEFAULT_STALE_HOURS);
  await db.runAsync("INSERT INTO app_metadata (key, value, updated_at) VALUES ('balance_stale_hours', '24', '2026-12-07T00:00:00.000Z')");
  assert.equal(await getStaleHours(db), DEFAULT_STALE_HOURS);
});

// ───────────────────────── accounts ─────────────────────────

await test('adding from the registry stores the parser\'s bank name, so messages land on the same account', async () => {
  const db = await fresh();
  await createAccount(db, 'u1', { bankKey: 'kotak', last4: '7777', label: 'Savings' });
  await createAccount(db, 'u1', { bankName: 'State Bank of India', last4: '1234' });
  await createAccount(db, 'u1', { bankName: 'Saraswat Bank', last4: null });
  const rows = await listAccounts(db, 'u1', NOW);
  const by = (last4: string | null) => rows.find((r) => r.last4 === last4)!;
  assert.deepEqual([by('7777').bank_name, by('7777').bank_key, by('7777').label], ['Kotak Bank', 'kotak', 'Savings']);
  assert.deepEqual([by('1234').bank_name, by('1234').bank_key], ['SBI', 'sbi'], 'a typed registry name is normalised');
  assert.deepEqual([by(null).bank_name, by(null).bank_key], ['Saraswat Bank', null]);
  // The SMS path now finds the account the person added instead of suggesting a second one.
  await recordAccountEvidence(db, 'u1', 'Kotak Bank', '7777');
  assert.equal((await listAccounts(db, 'u1', NOW)).length, 3);
  await assert.rejects(createAccount(db, 'u1', { bankKey: 'kotak', last4: '7777' }), /already exists/);
  await assert.rejects(createAccount(db, 'u1', { bankName: '', last4: null }), /bank name/);
  await assert.rejects(createAccount(db, 'u1', { bankKey: 'sbi', last4: '12a4' }), /last 3 or 4/);
  assert.equal(accountLabel(by('7777')), 'Savings');
  assert.equal(accountLabel({ label: null, bank_name: 'SBI', last4: '1234' }), 'SBI ··1234');
});

await test('editing changes only the nickname and the logo bank, never the identity that matches messages', async () => {
  const db = await fresh();
  const id = await createAccount(db, null, { bankName: 'Saraswat Bank', last4: '4321' });
  await updateAccount(db, null, id, { label: 'Home loan EMI', bankKey: 'bob' });
  let row = (await listAccounts(db, null, NOW))[0];
  assert.deepEqual([row.label, row.bank_key, row.bank_name, row.last4], ['Home loan EMI', 'bob', 'Saraswat Bank', '4321']);
  await updateAccount(db, null, id, { bankKey: null, label: '' });
  row = (await listAccounts(db, null, NOW))[0];
  assert.deepEqual([row.label, row.bank_key], [null, null]);
  await assert.rejects(updateAccount(db, null, id, { bankKey: 'nope' as never }), /Unknown bank/);
  await assert.rejects(updateAccount(db, 'someone-else', id, { label: 'x' }), /not found/);
});

await test('archiving hides an account from lists but keeps its balances; restoring brings it back', async () => {
  const db = await fresh();
  const id = await createAccount(db, null, { bankKey: 'axis', last4: '1111' });
  await recordBalance(db, null, id, 5000, { now: NOW });
  await setAccountArchived(db, null, id, true);
  assert.equal((await listAccounts(db, null, NOW)).length, 0);
  const all = await listAccounts(db, null, NOW, { includeArchived: true });
  assert.ok(all[0].archived_at);
  assert.equal(all[0].balance!.amount_paise, 5000);
  await assert.rejects(createAccount(db, null, { bankKey: 'axis', last4: '1111' }), /archived/);
  await setAccountArchived(db, null, id, false);
  assert.equal((await listAccounts(db, null, NOW)).length, 1);
});

await test('only an archived account can be removed; its balances go, a new account with the same number can be added', async () => {
  const db = await fresh();
  const id = await createAccount(db, null, { bankKey: 'axis', last4: '2222' });
  const keep = await createAccount(db, null, { bankKey: 'hdfc', last4: '3333' });
  await recordBalance(db, null, id, 5000, { now: NOW });
  await recordBalance(db, null, keep, 7000, { now: NOW });
  await assert.rejects(deleteArchivedAccount(db, null, id), /Archive the account first/);
  await setAccountArchived(db, null, id, true);
  await deleteArchivedAccount(db, null, id);
  const all = await listAccounts(db, null, NOW, { includeArchived: true });
  assert.deepEqual(all.map((a) => a.id), [keep], 'only the other account is left');
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM account_balance_snapshots WHERE account_id = ?', id))!.n, 0);
  assert.equal(all[0].balance!.amount_paise, 7000, 'the other account is untouched');
  await createAccount(db, null, { bankKey: 'axis', last4: '2222' }); // no "already exists" / "archived" error any more
  await assert.rejects(deleteArchivedAccount(db, 'someone-else', keep), /not found/);
});

await test('removing an account keeps its transactions, and an active plan paid from it blocks the removal', async () => {
  const db = await fresh();
  const id = await createAccount(db, null, { bankKey: 'axis', last4: '4444' });
  const t = new Date().toISOString();
  await db.runAsync(`INSERT INTO transactions (id, amount, amount_paise, direction, counterparty, category, transaction_date, bank_name, account_last4, source, sync_status, created_at, updated_at)
    VALUES ('tx-1', 10, 1000, 'expense', 'Tea stall', 'Food & Dining', ?, 'Axis Bank', '4444', 'manual', 'synced', ?, ?)`, t, t, t);
  await db.runAsync(`INSERT INTO investment_plans (id, name, platform, amount_paise, frequency, start_date, reminder_time, funding_account_id, status, created_at, updated_at)
    VALUES ('p-1', 'Index fund', 'other', 50000, 'daily', '2026-12-01', '09:00', ?, 'active', ?, ?)`, id, t, t);
  await setAccountArchived(db, null, id, true);
  await assert.rejects(deleteArchivedAccount(db, null, id), /Index fund/);
  assert.equal((await listAccounts(db, null, NOW, { includeArchived: true })).length, 1, 'nothing removed');
  await db.runAsync("UPDATE investment_plans SET status = 'completed' WHERE id = 'p-1'");
  await deleteArchivedAccount(db, null, id);
  assert.equal((await db.getFirstAsync<{ f: string | null }>("SELECT funding_account_id AS f FROM investment_plans WHERE id = 'p-1'"))!.f, null, 'the finished plan stays, unlinked');
  assert.equal((await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM transactions WHERE id = 'tx-1' AND deleted_at IS NULL"))!.n, 1, 'the payment stays');
});

await test('the recorded balance is the sum of the active accounts that have a trusted balance', async () => {
  const db = await fresh();
  assert.deepEqual(await accountsTotal(db, null, NOW), { totalPaise: 0, counted: 0, accounts: 0, estimated: false }, 'no accounts: nothing counted');
  const sbi = await createAccount(db, null, { bankKey: 'sbi', last4: '1111' });
  const bob = await createAccount(db, null, { bankKey: 'bob', last4: '2222' });
  const axis = await createAccount(db, null, { bankKey: 'axis', last4: '3333' });
  const icici = await createAccount(db, null, { bankKey: 'icici', last4: '4444' });
  await createAccount(db, null, { bankKey: 'hdfc', last4: '5555' }); // no balance yet
  await recordBalance(db, null, sbi, 61617, { now: NOW });
  await recordBalance(db, null, bob, 5927, { now: NOW });
  await recordBalance(db, null, axis, 99999, { now: NOW, reliable: false }); // could not be verified: left out
  await recordBalance(db, null, icici, 70000, { now: NOW });
  await setAccountArchived(db, null, icici, true); // archived: left out
  assert.deepEqual(await accountsTotal(db, null, NOW), { totalPaise: 61617 + 5927, counted: 2, accounts: 4, estimated: false });
  // a payment tagged to SBI after its stated balance moves the total with it
  await db.runAsync(`INSERT INTO transactions (id, user_id, amount, amount_paise, direction, counterparty, category, description, transaction_date, source, sync_status, bank_name, account_last4, created_at, updated_at)
    VALUES ('p1', NULL, 100, 10000, 'expense', 'Shop', 'Shopping', '', ?, 'manual', 'synced', 'SBI', '1111', ?, ?)`, new Date(NOW.getTime() + 1000).toISOString(), NOW.toISOString(), NOW.toISOString());
  const later = new Date(NOW.getTime() + 60_000);
  const total = await accountsTotal(db, null, later);
  assert.equal(total.totalPaise, 61617 + 5927 - 10000);
  assert.equal(total.estimated, true);
  const details = (await listAccounts(db, null, later, { includeArchived: true })).filter((account) => !account.archived_at);
  const sbiDetails = details.find((account) => account.id === sbi)!;
  const bobDetails = details.find((account) => account.id === bob)!;
  assert.deepEqual([sbiDetails.balance?.amount_paise, sbiDetails.transactionCount, sbiDetails.monthSpentPaise], [51617, 1, 10000]);
  assert.deepEqual([bobDetails.balance?.amount_paise, bobDetails.transactionCount, bobDetails.monthSpentPaise], [5927, 0, 0]);
  assert.equal(total.totalPaise, (sbiDetails.balance?.amount_paise ?? 0) + (bobDetails.balance?.amount_paise ?? 0));

});

await test('merging moves balance history to the surviving account', async () => {
  const db = await fresh();
  const a = await createAccount(db, null, { bankName: 'Saraswat Bank', last4: '2222' });
  const b = await createAccount(db, null, { bankName: 'Saraswat Co-op Bank', last4: '2222' });
  await recordBalance(db, null, a, 7000, { capturedAt: hoursAgo(1), now: NOW });
  await recordBalance(db, null, b, 3000, { capturedAt: hoursAgo(3), now: NOW });
  await mergeAccounts(db, null, a, b);
  assert.equal((await balanceHistory(db, null, b)).length, 2);
  assert.equal((await latestBalance(db, null, b))!.amount_paise, 7000);
  await assert.rejects(recordBalance(db, null, a, 1, { now: NOW }), /not found/, 'a merged-away account takes no new balances');
});

// ───────────────────────── SMS balances ─────────────────────────

const parse = (body: string, sender = 'AX-HDFCBK-S') => parseSmsTransaction({ sender, body, receivedAt: NOW.getTime(), partCount: 1 })!;

await test('the parser marks only an explicit, single available balance on an account as confident', () => {
  const ok = parse('Rs.450.00 debited from A/c XX1234 to RAHUL Ref 412345678901. Avl Bal Rs 12,345.67');
  assert.deepEqual([ok.balance, ok.balanceConfident, ok.accountRefKind, ok.accountLast4], [12345.67, true, 'account', '1234']);
  assert.equal(smsBalanceCandidate(ok), 1234567);
  const card = parse('Rs.450.00 spent on Card XX9876 at AMAZON Ref 412345678901. Avl Bal Rs 50,000.00');
  assert.equal(card.accountRefKind, 'card');
  assert.equal(smsBalanceCandidate(card), null, 'a card number does not identify the bank account');
  const loose = parse('Rs.450.00 debited from A/c XX1234 to RAHUL Ref 412345678901. Bal Rs 12,345.67');
  assert.equal(loose.balanceConfident, undefined, 'plain "Bal" may be another figure');
  const two = parse('Rs.450.00 debited from A/c XX1234 Ref 412345678901. Avl Bal Rs 100.00. Avail balance Rs 900.00');
  assert.equal(two.balanceConfident, undefined, 'two different balances are ambiguous');
  assert.equal(smsBalanceCandidate({ ...ok, bankName: undefined }), null, 'the bank must be named');
});

await test('captureSmsBalance stores a reliable SMS snapshot only for a known account, once per transaction', async () => {
  const db = await fresh();
  const p = parse('Rs.450.00 debited from A/c XX1234 to RAHUL Ref 412345678901. Avl Bal Rs 12,345.67');
  assert.equal(await captureSmsBalance(db, 'u1', p, { bankName: 'HDFC Bank', last4: '1234' }, 't1', NOW), null, 'no account yet: nothing stored');
  await createAccount(db, 'u1', { bankKey: 'hdfc', last4: '1234' });
  const s = await captureSmsBalance(db, 'u1', p, { bankName: 'HDFC Bank', last4: '1234' }, 't1', NOW);
  assert.deepEqual([s!.amount_paise, s!.source, s!.reliable, s!.source_ref], [1234567, 'sms', 1, 'txn:t1']);
  assert.equal(await captureSmsBalance(db, 'u1', p, { bankName: 'HDFC Bank', last4: '1234' }, 't1', NOW), null);
  assert.equal(await captureSmsBalance(db, 'u2', p, { bankName: 'HDFC Bank', last4: '1234' }, 't9', NOW), null, 'another person\'s account is never written');
});

const A: Session = { user: { id: 'user-A', full_name: 'A', email: 'a@x.com' }, access_token: 'tok-A', refresh_token: 'r', token_type: 'bearer' };

await test('end to end: a bank SMS with an available balance updates the account; a notification does not', async () => {
  const db = await fresh();
  setCustomDatabase(db); setTransactionServiceAdapter(db as never);
  (globalThis as { fetch: unknown }).fetch = async () => { throw new Error('offline'); };
  const id = await createAccount(db, 'user-A', { bankKey: 'hdfc', last4: '1234' });
  const at = Date.now() - 60_000;
  const sms = (body: string, source: SmsReceivedPayload['source'] = 'sms', sender = 'AX-HDFCBK-S'): SmsReceivedPayload => ({ sender, body, receivedAt: at, partCount: 1, source });
  await processIncomingSms(sms('Rs.450.00 debited from A/c XX1234 to RAHUL Ref 412345678901. Avl Bal Rs 12,345.67'), A);
  assert.equal((await latestBalance(db, 'user-A', id))!.amount_paise, 1234567);
  await processIncomingSms(sms('Rs.99.00 debited from A/c XX1234 to CAFE Ref 512345678901. Avl Bal Rs 999.00', 'truecaller_notification', 'HDFC Bank'), A);
  assert.equal((await latestBalance(db, 'user-A', id))!.amount_paise, 1234567, 'notification text is not the bank\'s own statement');
  const queued = await db.getAllAsync<{ entity_type: string }>('SELECT entity_type FROM sync_queue');
  assert.ok(queued.every((q) => q.entity_type === 'transaction'), 'only the transactions themselves are queued, never a balance');
  setCustomDatabase(null); setTransactionServiceAdapter(null as never);
});

// ───────────────────────── local only ─────────────────────────

await test('accounts and balances never enter the sync queue or the sync vocabulary', async () => {
  const db = await fresh();
  const a = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  const b = await createAccount(db, 'u1', { bankName: 'Saraswat Bank', last4: '1234' });
  await recordBalance(db, 'u1', a, 1000, { now: NOW });
  await updateAccount(db, 'u1', a, { label: 'Main' });
  await setAccountArchived(db, 'u1', b, true);
  await setAccountArchived(db, 'u1', b, false);
  await mergeAccounts(db, 'u1', b, a);
  assert.equal(await queueCount(db), 0);
  const types = readFileSync(new URL('../../db/types.ts', import.meta.url), 'utf8');
  const entityType = /export type SyncEntityType = ([^;]+);/.exec(types)![1];
  assert.doesNotMatch(entityType, /account|balance|bank/i);
  const queueCheck = [...readFileSync(new URL('../../db/schema.ts', import.meta.url), 'utf8').matchAll(/entity_type TEXT NOT NULL CHECK\(entity_type IN \(([^)]*)\)\)/g)].map((m) => m[1]).join(' ');
  assert.doesNotMatch(queueCheck, /account|balance|bank/i);
  for (const file of ['../accountBalanceService.ts', '../bankRegistry.ts']) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /SyncQueueRepository|enqueue\(|sync_queue/, `${file} must not queue anything`);
  }
});

await test('deleting a person\'s local data removes their accounts and balances, and nobody else\'s', async () => {
  const db = await fresh();
  const mine = await createAccount(db, 'u1', { bankKey: 'sbi', last4: '1234' });
  const theirs = await createAccount(db, 'u2', { bankKey: 'sbi', last4: '1234' });
  await recordBalance(db, 'u1', mine, 1000, { now: NOW });
  await recordBalance(db, 'u2', theirs, 2000, { now: NOW });
  await deleteUserLocalData('u1', db);
  assert.equal((await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM account_balance_snapshots WHERE user_id = 'u1'"))!.n, 0);
  assert.equal((await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM account_profiles WHERE user_id = ?', 'u1'))!.n, 0);
  assert.equal((await latestBalance(db, 'u2', theirs))!.amount_paise, 2000);
});

console.log(`\n${passed} accounts tests passed`);
await import('./cashBalance.test.ts');
