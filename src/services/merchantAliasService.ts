/**
 * Saved merchant and people names (table merchant_aliases, synced per account). One row links one bank name or UPI ID to the
 * name the person prefers; rows with the same preferred name are one identity. Transactions are never rewritten: see
 * payeeIdentity.ts for how the names are applied. Every change can be undone with the value it returns.
 */
import { withWriteLock } from '../db/writeLock.ts';
import { MetadataRepository } from '../db/repositories/metadataRepository.ts';
import { SyncQueueRepository, generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { isGenericMerchant } from './duplicateMatcher.ts';
import {
  createNameResolver, isVpaKey, knownPayees, normalizeMerchantKey, samePayee, suggestDuplicates, summarizePayees, vpaKey,
  type DuplicateSuggestion, type NameResolver, type NamedRow,
} from './payeeIdentity.ts';
import type { IDatabase } from '../db/types.ts';

export { normalizeMerchantKey } from './payeeIdentity.ts';

export interface MerchantAlias {
  id: string;
  user_id: string;
  match_key: string;
  original_text: string;
  display_name: string;
  category: string | null;
  created_at: string;
  updated_at: string;
}

/** Guest names are kept under an empty owner: local only, never queued, and moved to the account on import. */
const owner = (scope: string | null) => scope ?? '';
const MAX_NAME = 80;

const payload = (a: Pick<MerchantAlias, 'user_id' | 'match_key' | 'original_text' | 'display_name' | 'category'>) =>
  JSON.stringify({ user_id: a.user_id, match_key: a.match_key, original_text: a.original_text, display_name: a.display_name, category: a.category });

export async function listAliases(db: IDatabase, scope: string | null): Promise<MerchantAlias[]> {
  return db.getAllAsync<MerchantAlias>('SELECT * FROM merchant_aliases WHERE user_id = ? AND deleted_at IS NULL ORDER BY display_name ASC', owner(scope));
}

export async function loadNameResolver(db: IDatabase, scope: string | null): Promise<NameResolver> {
  return createNameResolver(await listAliases(db, scope));
}

/** What one name or UPI ID should lead to. `display` null removes the link. */
export interface AliasChange { key: string; original: string; display: string | null; category?: string | null }

/** Applies changes together (all or none) and returns the changes that put everything back. */
export async function applyAliasChanges(db: IDatabase, scope: string | null, changes: readonly AliasChange[]): Promise<AliasChange[]> {
  const user = owner(scope);
  return withWriteLock(async () => {
    const queue = new SyncQueueRepository(db);
    const now = new Date().toISOString();
    const undo: AliasChange[] = [];
    await db.execAsync('BEGIN TRANSACTION');
    try {
      for (const change of changes) {
        const existing = await db.getFirstAsync<MerchantAlias>('SELECT * FROM merchant_aliases WHERE user_id = ? AND match_key = ? AND deleted_at IS NULL', user, change.key);
        undo.unshift({ key: change.key, original: existing?.original_text ?? change.original, display: existing?.display_name ?? null, category: existing?.category ?? null });
        if (change.display === null) {
          if (!existing) continue;
          await db.runAsync(`UPDATE merchant_aliases SET deleted_at = ?, updated_at = ?, sync_status = 'pending_delete' WHERE id = ?`, now, now, existing.id);
          if (user) await queue.enqueue({ entity_type: 'merchant_alias', entity_id: existing.id, operation: 'delete', payload: JSON.stringify({ id: existing.id, user_id: user, deleted_at: now }) });
        } else if (existing) {
          const row = { ...existing, display_name: change.display, category: change.category === undefined ? existing.category : change.category };
          await db.runAsync(`UPDATE merchant_aliases SET display_name = ?, category = ?, updated_at = ?, sync_status = 'pending_update' WHERE id = ?`, row.display_name, row.category, now, row.id);
          if (user) await queue.enqueue({ entity_type: 'merchant_alias', entity_id: row.id, operation: 'update', payload: payload(row) });
        } else {
          const row = { id: generateUUID(), user_id: user, match_key: change.key, original_text: change.original.trim(), display_name: change.display, category: change.category ?? null };
          await db.runAsync(
            `INSERT INTO merchant_aliases (id, user_id, match_key, original_text, display_name, category, sync_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'pending_create', ?, ?)`,
            row.id, user, row.match_key, row.original_text, row.display_name, row.category, now, now);
          if (user) await queue.enqueue({ entity_type: 'merchant_alias', entity_id: row.id, operation: 'create', payload: payload(row) });
        }
      }
      await db.execAsync('COMMIT');
      return undo;
    } catch (err) { await db.execAsync('ROLLBACK'); throw err; }
  });
}

/** Saves (or updates) "originalText -> displayName [+ category]". Call only after the user agreed to remember it. */
export async function rememberAlias(
  db: IDatabase, scope: string | null, originalText: string, displayName: string, category?: string | null,
): Promise<MerchantAlias> {
  const key = normalizeMerchantKey(originalText);
  if (!key) throw new Error('Nothing to remember.');
  await applyAliasChanges(db, scope, [{ key, original: originalText, display: validName(displayName), category }]);
  return (await db.getFirstAsync<MerchantAlias>('SELECT * FROM merchant_aliases WHERE user_id = ? AND match_key = ? AND deleted_at IS NULL', owner(scope), key))!;
}

/** Remembers only the category for a payee. A preferred name that is already saved stays as it is. */
export async function rememberCategory(db: IDatabase, scope: string | null, name: string, category: string): Promise<void> {
  const key = normalizeMerchantKey(name);
  if (!key || isGenericMerchant(name)) return;
  const existing = (await listAliases(db, scope)).find((a) => a.match_key === key);
  await applyAliasChanges(db, scope, [{ key, original: name, display: existing?.display_name ?? name.trim(), category }]);
}

export async function removeAlias(db: IDatabase, scope: string | null, id: string): Promise<boolean> {
  const row = (await listAliases(db, scope)).find((a) => a.id === id);
  if (!row) return false;
  await applyAliasChanges(db, scope, [{ key: row.match_key, original: row.original_text, display: null }]);
  return true;
}

/** The saved name and category for an incoming payee. The bank's own name is what the caller stores. */
export async function applyAlias(
  db: IDatabase, scope: string | null, merchantText: string, vpa?: string | null,
): Promise<{ merchant: string; category: string | null; matched: boolean }> {
  const resolver = await loadNameResolver(db, scope);
  const row = { counterparty: merchantText, payee_vpa: vpa ?? null };
  const merchant = resolver.resolve(row); const category = resolver.categoryOf(row);
  return { merchant, category, matched: merchant !== merchantText || category !== null };
}

function validName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (!normalizeMerchantKey(clean)) throw new Error('Enter a name.');
  if (clean.length > MAX_NAME) throw new Error(`Use a name of at most ${MAX_NAME} characters.`);
  return clean;
}

// ---------------------------------------------------------------------------------------------- identities

type LedgerName = NamedRow & { id: string; merchant_phone: string | null };
const ledgerNames = (db: IDatabase, scope: string | null) => db.getAllAsync<LedgerName>(
  'SELECT id, counterparty, original_counterparty, payee_vpa, merchant_phone FROM transactions WHERE deleted_at IS NULL AND user_id IS ?', scope);

/** A link from a name to `target`; a name never links to itself, but keeps its saved category. */
const changeTo = (key: string, original: string, target: string, category?: string | null): AliasChange =>
  (key === normalizeMerchantKey(target) && !category ? { key, original, display: null } : { key, original, display: target });

export interface NamePreview {
  /** The name this payment will be shown under (the payee an alias of it already belongs to, if the typed name is one). */
  target: string;
  /** Saved payments that will change to it, this one included. */
  affected: number;
  /** Payments already under that name: saving joins the two. */
  existing: number;
  /** Other UPI IDs seen with the same bank name: possibly different people. */
  otherVpas: number;
  /** False for a placeholder such as "UPI payment", which says nothing about who was paid. */
  canRemember: boolean;
}

/** What "remember" would do, so the person can confirm it with open eyes. Read-only. */
export async function previewRemember(db: IDatabase, scope: string | null, transactionId: string, newName: string): Promise<NamePreview> {
  // Remembering replaces a "this transaction only" name on this payment, so it is counted under the bank's name.
  const rows = (await ledgerNames(db, scope)).map((r) => (r.id === transactionId ? { ...r, counterparty: r.original_counterparty ?? r.counterparty, original_counterparty: null } : r));
  const row = rows.find((r) => r.id === transactionId);
  if (!row) throw new Error('Transaction not found.');
  const aliases = await listAliases(db, scope);
  const { changes, target } = planRemember(aliases, row, validName(newName), otherVpas(rows, row));
  const before = createNameResolver(aliases);
  const after = createNameResolver(withChanges(aliases, changes));
  return {
    target,
    affected: rows.filter((r) => !samePayee(before.resolve(r), target) && samePayee(after.resolve(r), target)).length,
    existing: rows.filter((r) => samePayee(before.resolve(r), target)).length,
    otherVpas: otherVpas(rows, row),
    canRemember: changes.length > 0 || !isGenericMerchant(row.counterparty),
  };
}

/** UPI IDs, other than this payment's, that the bank reported under the same name. */
function otherVpas(rows: readonly NamedRow[], row: NamedRow): number {
  const raw = row.original_counterparty ?? row.counterparty;
  const own = row.payee_vpa?.toLowerCase();
  return new Set(rows.filter((r) => r.payee_vpa && samePayee(r.original_counterparty ?? r.counterparty, raw)).map((r) => r.payee_vpa!.toLowerCase()).filter((v) => v !== own)).size;
}

const withChanges = (aliases: readonly MerchantAlias[], changes: readonly AliasChange[]) => {
  const map = new Map(aliases.map((a) => [a.match_key, a as Pick<MerchantAlias, 'match_key' | 'original_text' | 'display_name' | 'category'>]));
  for (const c of changes) {
    if (c.display === null) map.delete(c.key);
    else map.set(c.key, { match_key: c.key, original_text: c.original, display_name: c.display, category: c.category ?? map.get(c.key)?.category ?? null });
  }
  return [...map.values()];
};

function planRemember(aliases: readonly MerchantAlias[], row: NamedRow, newName: string, others: number): { changes: AliasChange[]; target: string } {
  const raw = row.original_counterparty ?? row.counterparty;
  const key = normalizeMerchantKey(raw);
  // Typing a name that already belongs to another payee means that payee; the bank's own name means "no alias".
  const target = samePayee(newName, raw) ? newName : createNameResolver(aliases).resolveName(newName);
  const categoryOf = (k: string) => aliases.find((a) => a.match_key === k)?.category;
  const changes: AliasChange[] = [];
  if (row.payee_vpa) changes.push({ key: vpaKey(row.payee_vpa), original: row.payee_vpa.toLowerCase(), display: target });
  // A name shared by several UPI IDs does not say who was paid: then only this payment's UPI ID is remembered.
  if (key && !isGenericMerchant(raw) && !(row.payee_vpa && others)) {
    const change = changeTo(key, raw, target, categoryOf(key));
    if (change.display !== null || aliases.some((a) => a.match_key === key)) changes.push(change);
  }
  return { changes, target };
}

/** "Remember this alias": this bank name (and UPI ID, when known) is shown as `newName` from now on and in the past. */
export async function rememberName(db: IDatabase, scope: string | null, row: NamedRow, newName: string): Promise<{ target: string; undo: AliasChange[] }> {
  const { changes, target } = planRemember(await listAliases(db, scope), row, validName(newName), otherVpas(await ledgerNames(db, scope), row));
  if (!changes.length && isGenericMerchant(row.original_counterparty ?? row.counterparty)) {
    throw new Error('The bank did not say who this payment was for, so only this transaction can be renamed.');
  }
  return { target, undo: await applyAliasChanges(db, scope, changes) };
}

/**
 * Shows every payment of one payee under another name. With a name that is already another payee's, this links the two:
 * the caller must have asked the person first. Transactions, balances and expected payments are not touched.
 */
export async function renameIdentity(db: IDatabase, scope: string | null, current: string, newName: string, always = false): Promise<AliasChange[]> {
  const name = validName(newName);
  const aliases = await listAliases(db, scope);
  const resolver = createNameResolver(aliases);
  // Renaming back to one of its own linked names is fine; a name linked elsewhere means that other payee.
  const target = samePayee(resolver.resolveName(name), current) ? name : resolver.resolveName(name);
  const changes = aliases.filter((a) => samePayee(resolver.resolveName(a.display_name), current)).map((a) => changeTo(a.match_key, a.original_text, target, a.category));
  const key = normalizeMerchantKey(current);
  // Payments stored under the old preferred name (typed by hand, or by an earlier version) follow it. A different spelling
  // of the same name needs a row to carry it.
  if (!aliases.some((a) => a.match_key === key)) {
    if (always || (!samePayee(current, target) ? (await ledgerNames(db, scope)).some((r) => samePayee(r.counterparty, current)) : !changes.length)) changes.push({ key, original: current, display: target });
  }
  return applyAliasChanges(db, scope, changes);
}

/** Adds one more bank name to a payee, also one that has not appeared yet. */
export async function linkName(db: IDatabase, scope: string | null, name: string, into: string): Promise<AliasChange[]> {
  if (samePayee(name, into)) throw new Error('That is already this name.');
  if (isGenericMerchant(name)) throw new Error('That is a placeholder, not a name.');
  const held = (await loadNameResolver(db, scope)).resolveName(validName(name));
  if (samePayee(held, into)) throw new Error('That name is already linked here.');
  if (!samePayee(held, name)) throw new Error(`That name is linked to ${held}. Unlink it there first.`);
  return renameIdentity(db, scope, validName(name), into, true);
}

/** Separates one name or UPI ID again. Its saved category is kept. */
export async function unlinkAlias(db: IDatabase, scope: string | null, key: string): Promise<AliasChange[]> {
  const row = (await listAliases(db, scope)).find((a) => a.match_key === key);
  if (!row) return [];
  return applyAliasChanges(db, scope, [{ key, original: row.original_text, display: row.category && !isVpaKey(key) ? row.original_text : null }]);
}

/** Removes everything remembered about a payee: linked names and category. */
export async function forgetIdentity(db: IDatabase, scope: string | null, name: string): Promise<AliasChange[]> {
  const aliases = await listAliases(db, scope);
  const resolver = createNameResolver(aliases);
  return applyAliasChanges(db, scope, aliases.filter((a) => samePayee(resolver.resolveName(a.display_name), name)).map((a) => ({ key: a.match_key, original: a.original_text, display: null })));
}

const dismissedKey = (scope: string | null) => `payees_not_same_${owner(scope)}`;

async function dismissedPairs(db: IDatabase, scope: string | null): Promise<string[]> {
  try { return JSON.parse((await new MetadataRepository(db).get(dismissedKey(scope))) ?? '[]') as string[]; } catch { return []; }
}

/** "Not the same": this pair is not suggested again on this device. */
export async function dismissSuggestion(db: IDatabase, scope: string | null, key: string): Promise<void> {
  await new MetadataRepository(db).set(dismissedKey(scope), JSON.stringify([...new Set([...(await dismissedPairs(db, scope)), key])].slice(-500)));
}

export async function listDuplicateSuggestions(db: IDatabase, scope: string | null): Promise<DuplicateSuggestion[]> {
  const [resolver, rows, dismissed] = [await loadNameResolver(db, scope), await ledgerNames(db, scope), await dismissedPairs(db, scope)];
  return suggestDuplicates(summarizePayees(rows, resolver, isGenericMerchant), new Set(dismissed));
}

/** The payees in this account, most recent payment first, with the names linked to each. */
export async function listKnownPayees(db: IDatabase, scope: string | null): Promise<{ name: string; linked?: string[] }[]> {
  const resolver = await loadNameResolver(db, scope);
  const rows = await db.getAllAsync<NamedRow>('SELECT counterparty, original_counterparty, payee_vpa FROM transactions WHERE deleted_at IS NULL AND user_id IS ? ORDER BY transaction_date DESC', scope);
  return knownPayees(rows.filter((r) => !isGenericMerchant(r.counterparty)).map((r) => resolver.show(r)));
}

/** How many payments are shown under each name, keyed by normalized name. */
export async function countByPayee(db: IDatabase, scope: string | null): Promise<Map<string, { name: string; count: number }>> {
  const resolver = await loadNameResolver(db, scope);
  return new Map(summarizePayees(await ledgerNames(db, scope), resolver, isGenericMerchant).map((p) => [normalizeMerchantKey(p.name), { name: p.name, count: p.count }]));
}

/** Guest import: the names move to the account (an account's own alias for the same key wins) and are queued for upload. Runs inside the caller's transaction. */
export async function claimGuestAliases(db: IDatabase, userId: string, now: string): Promise<void> {
  const queue = new SyncQueueRepository(db);
  for (const a of await listAliases(db, null)) {
    if (await db.getFirstAsync('SELECT 1 AS x FROM merchant_aliases WHERE user_id = ? AND match_key = ? AND deleted_at IS NULL', userId, a.match_key)) continue;
    await db.runAsync(`UPDATE merchant_aliases SET user_id = ?, sync_status = 'pending_create', updated_at = ? WHERE id = ?`, userId, now, a.id);
    await queue.enqueue({ entity_type: 'merchant_alias', entity_id: a.id, operation: 'create', payload: payload({ ...a, user_id: userId }) });
  }
}

export interface RemoteAlias { id: string; match_key: string; original_text: string; display_name: string; category: string | null; deleted_at?: string | null; created_at: string; updated_at: string }

/**
 * Merges the account's aliases from the server (local unsynced edits win until pushed). Two devices can each have created a
 * row for the same name while offline; every device then keeps the most recently changed one and retires the other, so all
 * of them show the same name. Runs inside the caller's transaction.
 */
export async function mergeRemoteAliases(db: IDatabase, userId: string, remote: readonly RemoteAlias[]): Promise<void> {
  const queue = new SyncQueueRepository(db);
  const newest = new Map<string, RemoteAlias>();
  for (const r of remote) {
    if (r.deleted_at) continue;
    const best = newest.get(r.match_key);
    const gap = best ? Date.parse(r.updated_at) - Date.parse(best.updated_at) : 1;
    if (gap > 0 || (gap === 0 && r.id > best!.id)) newest.set(r.match_key, r);
  }
  const local = new Map((await db.getAllAsync<{ id: string; match_key: string; sync_status: string; deleted_at: string | null }>(
    'SELECT id, match_key, sync_status, deleted_at FROM merchant_aliases WHERE user_id = ?', userId)).map((l) => [l.id, l]));
  const unsentKeys = new Set([...local.values()].filter((l) => l.sync_status !== 'synced' && !l.deleted_at).map((l) => l.match_key));
  const retired = remote.filter((r) => !r.deleted_at && newest.get(r.match_key) !== r && !unsentKeys.has(r.match_key));
  const retiredIds = new Set(retired.map((r) => r.id));
  const now = new Date().toISOString();

  for (const r of retired) {
    if (local.get(r.id)?.sync_status !== 'synced' && local.has(r.id)) continue;
    await db.runAsync(`UPDATE merchant_aliases SET deleted_at = ?, updated_at = ?, sync_status = 'pending_delete' WHERE id = ? AND user_id = ?`, now, now, r.id, userId);
    await queue.enqueue({ entity_type: 'merchant_alias', entity_id: r.id, operation: 'delete', payload: JSON.stringify({ id: r.id, user_id: userId, deleted_at: now }) });
  }
  for (const r of remote) {
    if (retiredIds.has(r.id)) continue;
    const held = local.get(r.id);
    if (held) {
      if (held.sync_status === 'synced') {
        await db.runAsync('UPDATE merchant_aliases SET display_name = ?, category = ?, deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
          r.display_name, r.category, r.deleted_at ?? null, r.updated_at, r.id, userId);
      }
      continue;
    }
    if (r.deleted_at || await db.getFirstAsync('SELECT 1 AS x FROM merchant_aliases WHERE user_id = ? AND match_key = ? AND deleted_at IS NULL', userId, r.match_key)) continue;
    await db.runAsync(
      `INSERT INTO merchant_aliases (id, user_id, match_key, original_text, display_name, category, sync_status, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'synced', NULL, ?, ?)`,
      r.id, userId, r.match_key, r.original_text, r.display_name, r.category, r.created_at, r.updated_at);
  }
}
