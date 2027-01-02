/** Merchant and people names: SMS/manual matching, duplicates, UPI IDs, ambiguity, history, undo, sync, isolation, totals. */
import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { setCustomDatabase } from '../../db/database.ts';
import { runMigrations } from '../../db/migrations.ts';
import { TransactionRepository } from '../../db/repositories/transactionRepository.ts';
import type { Session, TransactionEntity } from '../../db/types.ts';
import { parseSmsTransaction } from '../../../transactionParser.ts';
import { filterTransactionList } from '../../screens/transactionsFilters.ts';
import { createExpected, findOpenForPerson, getExpected } from '../expectedPaymentService.ts';
import { importGuestData } from '../guestModeService.ts';
import { deleteUserLocalData } from '../localDataService.ts';
import {
  applyAliasChanges, countByPayee, dismissSuggestion, forgetIdentity, linkName, listAliases, listDuplicateSuggestions, listKnownPayees, mergeRemoteAliases,
  previewRemember, rememberCategory, rememberName, renameIdentity, unlinkAlias, type RemoteAlias,
} from '../merchantAliasService.ts';
import { buildMonthlyReport, verifyReport } from '../monthlyReportService.ts';
import { createNameResolver, matchPayees, namesLookAlike } from '../payeeIdentity.ts';
import { aggregatePeople, totalsOf } from '../peopleService.ts';
import { SyncEngine } from '../syncEngine.ts';
import { addTransaction, completeTransactionReview, getGuestTransactions, getTransactions, ingestDetectedTransaction, rememberTransactionName, setTransactionServiceAdapter, updateTransactionDetails } from '../transactionService.ts';

const session = (id: string): Session => ({ user: { id, full_name: id, email: `${id}@x.y` }, access_token: 't', refresh_token: 'r', token_type: 'bearer' });
const A = session('user-A'); const B = session('user-B');
const realFetch = globalThis.fetch;
const offline = () => { globalThis.fetch = (async () => { throw new TypeError('network'); }) as typeof fetch; };
offline();

async function fresh() {
  const db = new NodeSqliteAdapter();
  await runMigrations(db);
  setCustomDatabase(db); setTransactionServiceAdapter(db);
  return db;
}
const at = Date.UTC(2026, 10, 20, 6);
let minute = 0; let ref = 500000000000;
/** A real bank message, through the real parser, so the payee is exactly what the bank wrote. */
async function bank(to: string, amount: number, who: Session | null = A, source: 'sms' | 'payment_notification' = 'sms'): Promise<TransactionEntity> {
  const receivedAt = at + (minute += 30) * 60_000;
  const parsed = parseSmsTransaction({ sender: 'AX-HDFCBK-S', body: `Rs.${amount}.00 debited from A/c XX1234 to ${to} Ref ${ref += 1}`, receivedAt } as never);
  assert.ok(parsed, to);
  return (await ingestDetectedTransaction(parsed, { source, detectedAt: receivedAt }, who)).transaction;
}
const manual = (counterparty: string, amount: number, who: Session | null = A) => addTransaction(
  { amount, direction: 'expense', counterparty, category: 'Food & Dining', transaction_date: new Date(at + (minute += 30) * 60_000).toISOString() }, who);
const shown = async (id: string, who: Session | null = A) => (who ? await getTransactions(who.user.id) : await getGuestTransactions()).find((t) => t.id === id)!;
const names = async (who: Session | null = A) => (who ? await getTransactions(who.user.id) : await getGuestTransactions()).map((t) => t.counterparty).sort();
const stored = (db: NodeSqliteAdapter, id: string) => new TransactionRepository(db).getById(id).then((t) => t!);

async function smsAndManual() {
  const db = await fresh();
  const past = await bank('RAMESH KUMAR', 120);
  const rawBefore = await stored(db, past.id);
  const preview = await previewRemember(db, 'user-A', past.id, 'SPIT Mess');
  assert.deepEqual([preview.target, preview.affected, preview.existing, preview.canRemember], ['SPIT Mess', 1, 0, true]);
  assert.equal(await rememberTransactionName(past.id, 'SPIT Mess', A), 'SPIT Mess');
  // past, future SMS, future notification and manual entries all show the name; each row keeps what the bank (or person) wrote
  const future = await bank('Ramesh  Kumar', 80);
  const notified = await bank('RAMESH KUMAR', 60, A, 'payment_notification');
  const typed = await manual('ramesh kumar', 40);
  const direct = await manual('SPIT Mess', 30);
  for (const t of [future, notified, typed, direct]) assert.equal(t.counterparty, 'SPIT Mess');
  assert.deepEqual(new Set(await names()), new Set(['SPIT Mess']));
  const rawAfter = await stored(db, past.id);
  for (const key of ['counterparty', 'description', 'amount_paise', 'transaction_date', 'reference_id', 'fingerprint', 'sync_status'] as const) assert.equal(rawAfter[key], rawBefore[key], key);
  assert.equal(rawAfter.counterparty, 'RAMESH KUMAR');
  assert.equal((await stored(db, notified.id)).counterparty, 'RAMESH KUMAR');
  assert.equal((await shown(past.id)).source_name, 'RAMESH KUMAR');
  assert.equal(await forgetIdentity(db, 'user-A', 'SPIT Mess').then((u) => u.length), 1);
  assert.equal((await shown(past.id)).counterparty, 'RAMESH KUMAR', 'nothing was rewritten, so forgetting restores it');
  db.close();
}

async function oneTransactionOnly() {
  const db = await fresh();
  const one = await bank('RAMESH KUMAR', 120); const two = await bank('RAMESH KUMAR', 50);
  await updateTransactionDetails(one.id, { counterparty: 'Birthday gift' }, A);
  assert.deepEqual([(await shown(one.id)).counterparty, (await shown(one.id)).source_name, (await shown(two.id)).counterparty], ['Birthday gift', 'RAMESH KUMAR', 'RAMESH KUMAR']);
  assert.equal((await listAliases(db, 'user-A')).length, 0);
  // renaming twice keeps the bank's name, not the first rename
  await updateTransactionDetails(one.id, { counterparty: 'Gift' }, A);
  assert.equal((await stored(db, one.id)).original_counterparty, 'RAMESH KUMAR');
  await updateTransactionDetails(one.id, { counterparty: 'Ramesh Kumar' }, A);
  assert.equal((await stored(db, one.id)).original_counterparty, null, 'back to the bank name');
  // an alias applies to the others, but this payment can be told apart from it
  await rememberTransactionName(two.id, 'SPIT Mess', A);
  await updateTransactionDetails(one.id, { counterparty: 'Ramesh Kumar' }, A);
  assert.deepEqual([(await shown(one.id)).counterparty, (await shown(two.id)).counterparty], ['Ramesh Kumar', 'SPIT Mess']);
  // remembering from a payment that had its own name drops that name
  await updateTransactionDetails(one.id, { counterparty: 'Gift' }, A);
  await rememberTransactionName(one.id, 'Hostel Mess', A);
  assert.deepEqual(await names(), ['Hostel Mess', 'Hostel Mess']);
  await assert.rejects(rememberTransactionName(one.id, 'X', B), /different account/);
  await assert.rejects(rememberTransactionName(one.id, '  ', A), /Enter a name/);
  db.close();
}

async function duplicatesNeedConfirmation() {
  const db = await fresh();
  await bank('AKSH KHATOR', 100); await bank('AKSH AMOL KHATOR', 200); await bank('ZOMATO', 300);
  assert.deepEqual([namesLookAlike('Aksh Khator', 'Aksh Amol Khator'), namesLookAlike('Aksh Khator', 'Aksh Khanna'), namesLookAlike('SPJIMR MESS', 'SPJIMR MESS 2'), namesLookAlike('Ramesh', 'Ramesh Kumar')], [true, false, false, false]);
  const before = totalsOf(await getTransactions('user-A'));
  const [pair, ...rest] = await listDuplicateSuggestions(db, 'user-A');
  assert.equal(rest.length, 0); assert.equal(pair.reason, 'name');
  assert.equal(new Set(await names()).size, 3, 'a suggestion links nothing by itself');
  const undo = await linkName(db, 'user-A', 'AKSH AMOL KHATOR', 'AKSH KHATOR');
  const people = aggregatePeople(await getTransactions('user-A'));
  const aksh = people.find((p) => p.name === 'Aksh Khator')!;
  assert.deepEqual([people.length, aksh.count, aksh.outgoingPaise], [2, 2, 30000]);
  assert.ok(aksh.names.includes('AKSH AMOL KHATOR'));
  assert.deepEqual(totalsOf(await getTransactions('user-A')), before, 'totals are untouched by linking');
  assert.equal((await listDuplicateSuggestions(db, 'user-A')).length, 0);
  await applyAliasChanges(db, 'user-A', undo);
  assert.equal(aggregatePeople(await getTransactions('user-A')).length, 3);
  await dismissSuggestion(db, 'user-A', pair.key);
  assert.equal((await listDuplicateSuggestions(db, 'user-A')).length, 0, '"Not the same" is remembered');
  await bank('AKSH RAJ KHATOR', 10);
  const risky = await listDuplicateSuggestions(db, 'user-A');
  assert.equal(risky.length, 1); // Amol/Raj differ from each other; the dismissed pair stays away
  db.close();
}

async function upiIdsAndAmbiguity() {
  const db = await fresh();
  const mess = await bank('VPA ramesh.k@okaxis', 120); const other = await bank('VPA ramesh.k@ybl', 90);
  assert.deepEqual([mess.counterparty, mess.payee_vpa, other.payee_vpa], ['ramesh.k', 'ramesh.k@okaxis', 'ramesh.k@ybl']);
  const mail = parseSmsTransaction({ sender: 'AX-HDFCBK-S', body: 'Rs.10.00 debited from A/c XX1234 to shop@gmail.com Ref 999999999999', receivedAt: at } as never);
  assert.equal(mail?.payeeVpa, undefined, 'an e-mail address is not a UPI ID');
  const preview = await previewRemember(db, 'user-A', mess.id, 'SPIT Mess');
  assert.deepEqual([preview.otherVpas, preview.affected], [1, 1]);
  await rememberTransactionName(mess.id, 'SPIT Mess', A);
  assert.equal((await bank('VPA ramesh.k@okaxis', 50)).counterparty, 'SPIT Mess');
  assert.equal((await bank('VPA ramesh.k@ybl', 50)).counterparty, 'ramesh.k', 'same name, another UPI ID: may be someone else');
  assert.equal((await bank('ramesh.k', 20)).counterparty, 'ramesh.k', 'no UPI ID to tell who it was: not guessed');
  assert.deepEqual((await listAliases(db, 'user-A')).map((a) => a.match_key), ['vpa:ramesh.k@okaxis']);
  assert.ok(!(await listDuplicateSuggestions(db, 'user-A')).some((s) => s.reason === 'upi'));
  // a second payee that turns up later under an already linked name and a confirmed UPI ID is not swept in
  const r = createNameResolver([{ match_key: 'vpa:asha@upi', original_text: 'asha@upi', display_name: 'Tailor', category: null }, { match_key: 'asha', original_text: 'Asha', display_name: 'Tailor', category: 'Shopping' }]);
  assert.deepEqual([r.resolve({ counterparty: 'Asha', payee_vpa: 'asha@upi' }), r.resolve({ counterparty: 'Asha', payee_vpa: 'asha2@upi' }), r.resolve({ counterparty: 'Asha' })], ['Tailor', 'Asha', 'Tailor']);
  assert.equal(r.categoryOf({ counterparty: 'Asha', payee_vpa: 'asha@upi' }), 'Shopping');
  // the same UPI ID under two names is strong evidence, but still only a question
  const db2 = await fresh();
  const x = await bank('VPA canteen@okicici', 10); await bank('VPA canteen@okicici', 10);
  await updateTransactionDetails(x.id, { counterparty: 'Canteen' }, A);
  await db2.runAsync("UPDATE transactions SET counterparty = 'College Food', original_counterparty = NULL WHERE id = ?", x.id);
  assert.deepEqual((await listDuplicateSuggestions(db2, 'user-A')).map((s) => s.reason), ['upi']);
  db.close(); db2.close();
}

async function placeholdersAreNeverLearned() {
  const db = await fresh();
  const t = await manual('UPI payment', 10);
  assert.equal((await previewRemember(db, 'user-A', t.id, 'Landlord')).canRemember, false);
  await assert.rejects(rememberTransactionName(t.id, 'Landlord', A), /only this transaction/);
  await assert.rejects(linkName(db, 'user-A', 'UPI payment', 'Landlord'), /placeholder/);
  const pay = await bank('RAMESH KUMAR', 75);
  await completeTransactionReview(pay.id, { counterparty: 'Mess', category: 'Groceries' }, A);
  assert.deepEqual((await listAliases(db, 'user-A')).map((a) => [a.match_key, a.display_name, a.category]), [['ramesh kumar', 'RAMESH KUMAR', 'Groceries']], 'review remembers the category, never the name');
  db.close();
}

async function manageAndUndo() {
  const db = await fresh(); const u = 'user-A';
  await bank('RAMESH KUMAR', 120); await bank('R KUMAR FOODS', 80); await manual('SPIT Mess', 10);
  await rememberCategory(db, u, 'RAMESH KUMAR', 'Groceries');
  await rememberName(db, u, { counterparty: 'RAMESH KUMAR' }, 'SPIT Mess');
  await linkName(db, u, 'R KUMAR FOODS', 'SPIT Mess');
  await linkName(db, u, 'Ramesh Canteen', 'SPIT Mess'); // not seen yet
  assert.equal((await bank('RAMESH CANTEEN', 5)).counterparty, 'SPIT Mess');
  await assert.rejects(linkName(db, u, 'R KUMAR FOODS', 'Zomato'), /Unlink it there first/);
  await assert.rejects(linkName(db, u, 'R KUMAR FOODS', 'SPIT Mess'), /already linked/);
  const undoRename = await renameIdentity(db, u, 'SPIT Mess', 'Hostel Mess');
  assert.deepEqual(new Set(await names()), new Set(['Hostel Mess']), 'the typed name follows too');
  await applyAliasChanges(db, u, undoRename);
  assert.deepEqual(new Set(await names()), new Set(['SPIT Mess']));
  const undoUnlink = await unlinkAlias(db, u, 'ramesh kumar');
  assert.ok((await names()).includes('RAMESH KUMAR'));
  assert.equal((await listAliases(db, u)).find((a) => a.match_key === 'ramesh kumar')!.category, 'Groceries', 'the category survives unlinking');
  await applyAliasChanges(db, u, undoUnlink);
  const before = (await listAliases(db, u)).map((a) => [a.match_key, a.display_name, a.category]).sort();
  await applyAliasChanges(db, u, await forgetIdentity(db, u, 'SPIT Mess'));
  assert.deepEqual((await listAliases(db, u)).map((a) => [a.match_key, a.display_name, a.category]).sort(), before, 'forget can be undone in full');
  // typing a linked name offers the payee it belongs to; renaming in a circle ends cleanly
  assert.deepEqual(matchPayees('r kumar fo', await listKnownPayees(db, u)), ['SPIT Mess']);
  await renameIdentity(db, u, 'SPIT Mess', 'RAMESH KUMAR'); await renameIdentity(db, u, 'RAMESH KUMAR', 'SPIT Mess');
  assert.deepEqual(new Set(await names()), new Set(['SPIT Mess']));
  const loop = createNameResolver([{ match_key: 'a', original_text: 'A', display_name: 'B', category: null }, { match_key: 'b', original_text: 'B', display_name: 'A', category: null }]);
  assert.ok(['A', 'B'].includes(loop.resolveName('A')), 'a loop made by two devices ends');
  db.close();
}

async function searchReportAndObligations() {
  const db = await fresh(); const u = 'user-A';
  const owed = await createExpected(db, u, { person: 'Aksh Khator', amountPaise: 50000, direction: 'pay' } as never);
  await bank('AKSH AMOL KHATOR', 500); await bank('RAMESH KUMAR', 120);
  const now = new Date(at); const report = () => buildMonthlyReport(db, u, '2026-11', now);
  const before = await report();
  await linkName(db, u, 'AKSH AMOL KHATOR', 'Aksh Khator');
  await rememberName(db, u, { counterparty: 'RAMESH KUMAR' }, 'SPIT Mess');
  const exp = (await getExpected(db, u, owed.id))!;
  assert.deepEqual([exp.paid_paise, exp.status, exp.person], [0, 'pending', 'Aksh Khator'], 'linking never settles or renames an obligation');
  assert.equal((await findOpenForPerson(db, u, 'AKSH AMOL KHATOR', 'pay')).length, 1);
  const after = await report();
  assert.deepEqual(after.summary, before.summary); assert.deepEqual(verifyReport(after), []);
  assert.ok(after.transactions.some((t) => t.description.startsWith('SPIT Mess')));
  const list = await getTransactions(u);
  const find = (query: string) => filterTransactionList(list, { type: 'all', category: null, query }).length;
  assert.deepEqual([find('spit'), find('ramesh'), find('amol'), find('nobody')], [1, 1, 1, 0]);
  assert.deepEqual([...(await countByPayee(db, u)).values()].map((p) => p.count).sort(), [1, 1]);
  db.close();
}

/** The same payment typed by hand under the saved name and then reported by the bank stays one payment. */
async function duplicateDetectionUsesSavedName() {
  const db = await fresh();
  await rememberName(db, 'user-A', { counterparty: 'RAMESH KUMAR' }, 'SPIT Mess');
  const when = at + (minute + 30) * 60_000;
  await addTransaction({ amount: 64, direction: 'expense', counterparty: 'SPIT Mess', category: 'Food & Dining', transaction_date: new Date(when).toISOString() }, A);
  const seen = await bank('RAMESH KUMAR', 64);
  assert.ok(seen.possible_duplicate_of, 'recognised as the payment already typed in');
  const unrelated = await bank('RAMESH KUMAR', 65);
  assert.equal(unrelated.possible_duplicate_of, null);
  db.close();
}

async function guestAndIsolation() {
  const db = await fresh();
  const g = await bank('RAMESH KUMAR', 10, null);
  await rememberTransactionName(g.id, 'Guest Mess', null);
  assert.equal((await shown(g.id, null)).counterparty, 'Guest Mess');
  assert.equal((await db.getAllAsync("SELECT 1 FROM sync_queue WHERE entity_type = 'merchant_alias'")).length, 0, 'guest names are never queued');
  const a = await bank('RAMESH KUMAR', 20, A); const b = await bank('RAMESH KUMAR', 30, B);
  assert.deepEqual([a.counterparty, b.counterparty], ['RAMESH KUMAR', 'RAMESH KUMAR']);
  await rememberTransactionName(a.id, 'A Mess', A);
  assert.deepEqual([await names(A), await names(B), await names(null)], [['A Mess'], ['RAMESH KUMAR'], ['Guest Mess']]);
  assert.equal((await listAliases(db, 'user-B')).length, 0);
  await assert.rejects(previewRemember(db, 'user-B', a.id, 'X'), /not found/);
  assert.equal((await unlinkAlias(db, 'user-B', 'ramesh kumar')).length, 0);
  await importGuestData('user-B', db);
  assert.deepEqual(new Set(await names(B)), new Set(['Guest Mess']), 'guest names move with the data');
  assert.equal((await db.getAllAsync("SELECT 1 FROM sync_queue WHERE entity_type = 'merchant_alias' AND json_extract(payload, '$.user_id') = 'user-B'")).length, 1);
  assert.deepEqual(await names(A), ['A Mess']);
  await deleteUserLocalData('user-B', db);
  assert.equal((await db.getAllAsync("SELECT 1 FROM merchant_aliases WHERE user_id = 'user-B'")).length, 0);
  assert.equal((await listAliases(db, 'user-A')).length, 1);
  db.close();
}

async function offlineSync() {
  type Op = { entity_type: string; entity_id: string; operation: string; operation_id: string; payload: Record<string, unknown> };
  const db = await fresh(); const engine = new SyncEngine(db);
  const t = await bank('VPA ramesh.k@okaxis', 120);
  await updateTransactionDetails(t.id, { counterparty: 'Gift' }, A);
  await rememberName(db, 'user-A', { counterparty: 'ZOMATO LTD' }, 'Zomato');
  await rememberName(db, 'user-B', { counterparty: 'SECRET' }, 'B only');
  const seen: Op[] = [];
  globalThis.fetch = (async (_u: unknown, init?: { body?: string }) => {
    const items = (JSON.parse(init!.body!) as { items: Op[] }).items; seen.push(...items);
    return new Response(JSON.stringify({ server_time: new Date().toISOString(), results: items.map((i) => ({ operation_id: i.operation_id, entity_id: i.entity_id, operation: i.operation, status: 'synced', server_version: 1, updated_at: new Date().toISOString() })) }), { status: 200 });
  }) as typeof fetch;
  await engine.pushPendingChanges(A);
  offline();
  const tx = seen.find((o) => o.entity_type === 'transaction')!.payload;
  assert.deepEqual([tx.counterparty, tx.original_counterparty, tx.payee_vpa], ['Gift', 'ramesh.k', 'ramesh.k@okaxis']);
  assert.ok(!('source_name' in tx) && !('linked_names' in tx));
  assert.deepEqual(seen.filter((o) => o.entity_type === 'merchant_alias').map((o) => o.payload.display_name), ['Zomato'], "B's names never travel under A");

  // Two phones named the same payee differently while offline: both end on the latest change, whatever the order.
  const row = (id: string, display_name: string, updated_at: string): RemoteAlias => ({ id, match_key: 'asha', original_text: 'ASHA', display_name, category: null, deleted_at: null, created_at: updated_at, updated_at });
  const older = row('id-1', 'Tailor', '2026-11-01T00:00:00Z'); const newer = row('id-2', 'Asha Boutique', '2026-11-02T00:00:00Z');
  for (const order of [[older, newer], [newer, older]]) for (const held of [older, newer]) {
    const phone = await fresh();
    await mergeRemoteAliases(phone, 'user-A', [held]);
    await mergeRemoteAliases(phone, 'user-A', order);
    assert.deepEqual((await listAliases(phone, 'user-A')).map((a) => [a.id, a.display_name]), [['id-2', 'Asha Boutique']]);
    assert.equal((await listAliases(phone, 'user-B')).length, 0);
    await mergeRemoteAliases(phone, 'user-A', [{ ...newer, deleted_at: '2026-11-03T00:00:00Z' }]);
    assert.equal((await listAliases(phone, 'user-A')).length, 0, 'an unlink on another phone arrives');
    phone.close();
  }
  // An unsent change on this phone is not overwritten by a pull.
  const phone = await fresh();
  await rememberName(phone, 'user-A', { counterparty: 'ASHA' }, 'My tailor');
  await mergeRemoteAliases(phone, 'user-A', [newer]);
  assert.deepEqual((await listAliases(phone, 'user-A')).map((a) => a.display_name), ['My tailor']);
  phone.close();

  // Transactions pulled from a new and from an older server.
  const other = await fresh(); const repo = new TransactionRepository(other);
  const base = { id: 'r1', user_id: 'user-A', amount: 120, amount_paise: 12000, direction: 'expense' as const, counterparty: 'Gift', category: 'Food & Dining', description: '', transaction_date: new Date(at).toISOString(), source: 'sms' as const, server_version: 1, created_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-20T00:00:00Z' };
  await repo.mergeRemoteTransaction({ ...base, original_counterparty: 'ramesh.k', payee_vpa: 'ramesh.k@okaxis' });
  await repo.mergeRemoteTransaction({ ...base, server_version: 2, updated_at: '2026-11-21T00:00:00Z' });
  const merged = (await repo.getById('r1'))!;
  assert.deepEqual([merged.original_counterparty, merged.payee_vpa, merged.server_version], ['ramesh.k', 'ramesh.k@okaxis', 2]);
  other.close(); db.close();
}

try {
  await smsAndManual(); await oneTransactionOnly(); await duplicatesNeedConfirmation(); await upiIdsAndAmbiguity(); await placeholdersAreNeverLearned();
  await manageAndUndo(); await searchReportAndObligations(); await duplicateDetectionUsesSavedName(); await guestAndIsolation(); await offlineSync();
} finally { globalThis.fetch = realFetch; }
console.log('merchant alias tests passed');
