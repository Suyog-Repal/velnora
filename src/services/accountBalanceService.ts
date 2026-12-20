import { generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { IDatabase } from '../db/types.ts';
import type { Scope } from './categoryService.ts';
import { parseMoneyToPaise } from './splitDraft.ts';
import { MetadataRepository } from '../db/repositories/metadataRepository.ts';
import { SQL_COUNTS_AS_EXPENSE } from './ledgerRules.ts';

/**
 * Account balances, local only (never queued for sync). A stored balance is only ever what someone or something stated:
 * typed in by the person, read from a bank SMS that clearly gave the available balance, or (later) a verified integration.
 *
 * What is shown and checked (currentBalance) is the newest stated balance moved by the payments tagged to that account
 * since it was true: an ESTIMATE, labelled as one, because Velnora may not see every payment. The person chose this
 * (a deliberate departure from spec section 4); a newly stated balance always replaces the estimate.
 *
 * The newest snapshot is the starting point. Whether it can be relied on is a separate question (balanceFreshness): an old or
 * unreliable one is "unknown", and unknown must never be presented as sufficient or insufficient.
 */
export type BalanceSource = 'manual' | 'sms' | 'verified_integration';

export interface BalanceSnapshot {
  id: string;
  user_id: string | null;
  account_id: string;
  amount_paise: number;
  captured_at: string;
  source: BalanceSource;
  /** 1 = can be used for smart checks; 0 = shown for information only. */
  reliable: 0 | 1;
  source_ref: string | null;
  created_at: string;
}

export type FreshnessState = 'fresh' | 'stale' | 'unknown';
export interface Freshness { state: FreshnessState; ageMs: number | null }

/**
 * Balances do not go out of date (the person's choice, 2026-12-08): payments tagged to an account keep its estimate
 * current, so the "balance stays current for" setting was removed. The freshness rule stays (and takes an explicit
 * threshold in tests and the native twin); the threshold is simply far away. An unverified balance is still never used.
 */
export const DEFAULT_STALE_HOURS = 24 * 365 * 100;
/** About a trillion rupees: anything larger is a typing or parsing mistake. */
const MAX_ABS_PAISE = 100_000_000_000_000;
/** A balance dated further ahead than this is a clock or parsing problem, not a real reading. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export const SOURCE_LABELS: Record<BalanceSource, string> = { manual: 'Entered by you', sms: 'From bank SMS', verified_integration: 'Verified' };

const scopeWhere = '(user_id = ? OR (user_id IS NULL AND ? IS NULL))';

type AccountDataListener = (scope: Scope) => void;
const accountListeners = new Set<AccountDataListener>();
/** Called after a balance is stored or removed, or an account is renamed, archived or merged (investment reminders re-check). */
export function onAccountDataChanged(listener: AccountDataListener): () => void { accountListeners.add(listener); return () => { accountListeners.delete(listener); }; }
export function notifyAccountDataChanged(scope: Scope): void {
  for (const l of [...accountListeners]) { try { l(scope); } catch { /* a listener never breaks a save */ } }
}

/** The threshold in use. A value saved by the old setting ('balance_stale_hours') is ignored. */
export async function getStaleHours(_db: IDatabase): Promise<number> {
  return DEFAULT_STALE_HOURS;
}

/**
 * Whether a balance can be relied on right now. No snapshot, or one marked unreliable: unknown. Older than the staleness
 * threshold: stale. Otherwise fresh. A reading dated slightly in the future (clock drift) counts as just taken.
 */
export function balanceFreshness(snapshot: Pick<BalanceSnapshot, 'captured_at' | 'reliable'> | null, now: Date, staleHours = DEFAULT_STALE_HOURS): Freshness {
  if (!snapshot) return { state: 'unknown', ageMs: null };
  const at = Date.parse(snapshot.captured_at);
  if (!Number.isFinite(at)) return { state: 'unknown', ageMs: null };
  const ageMs = Math.max(0, now.getTime() - at);
  if (!snapshot.reliable) return { state: 'unknown', ageMs };
  return { state: ageMs > staleHours * 3_600_000 ? 'stale' : 'fresh', ageMs };
}

/** "just now", "12 min ago", "5 h ago", "3 days ago". */
export function relativeAge(ageMs: number | null): string {
  if (ageMs === null) return 'never';
  const min = Math.floor(ageMs / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** "12,500.50" -> 1250050, "-300" -> -30000 (an overdrawn account). Null when it is not a valid amount. */
export function parseBalanceInput(text: string): number | null {
  const t = text.trim();
  const negative = /^-/.test(t);
  const paise = parseMoneyToPaise(negative ? t.slice(1) : t);
  if (paise === null || Math.abs(paise) > MAX_ABS_PAISE) return null;
  return negative ? -paise : paise;
}

export interface BalanceStatus {
  state: FreshnessState;
  /** Short badge text. */
  badge: string;
  /** One line under the amount. */
  detail: string;
}

/**
 * How a balance is described on screen. Wording never calls an old, unreliable or missing balance "current".
 */
export function balanceStatus(snapshot: (BalanceSnapshot & Partial<Pick<BalanceView, 'estimated' | 'changes'>>) | null, now: Date, staleHours = DEFAULT_STALE_HOURS): BalanceStatus {
  const f = balanceFreshness(snapshot, now, staleHours);
  if (!snapshot) return { state: 'unknown', badge: 'Not set', detail: 'Add the balance so Velnora can check it before payments.' };
  const n = snapshot.changes ?? 0;
  const source = snapshot.estimated ? `${SOURCE_LABELS[snapshot.source]}, then ${n} payment${n === 1 ? '' : 's'}` : SOURCE_LABELS[snapshot.source];
  if (!snapshot.reliable) return { state: 'unknown', badge: 'Not verified', detail: `${source} · ${relativeAge(f.ageMs)} · not used for balance checks` };
  if (f.state === 'stale') return { state: 'stale', badge: 'Out of date', detail: `${source} · ${relativeAge(f.ageMs)} · update it to use balance checks` };
  return { state: 'fresh', badge: snapshot.estimated ? 'Estimated' : 'Current', detail: `${source} · ${relativeAge(f.ageMs)}` };
}

async function activeAccount(db: IDatabase, scope: Scope, accountId: string): Promise<{ id: string } | null> {
  return db.getFirstAsync<{ id: string }>(`SELECT id FROM account_profiles WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`, accountId, scope, scope);
}

/**
 * Stores one stated balance. Returns the new snapshot, or null when the same source reference was already recorded
 * (the same bank message seen twice). Throws a readable error for a bad amount, date or account.
 */
export async function recordBalance(db: IDatabase, scope: Scope, accountId: string, amountPaise: number, opts: {
  source?: BalanceSource; reliable?: boolean; capturedAt?: string; sourceRef?: string | null; now?: Date;
} = {}): Promise<BalanceSnapshot | null> {
  if (!Number.isSafeInteger(amountPaise) || Math.abs(amountPaise) > MAX_ABS_PAISE) throw new Error('Enter a valid balance.');
  const now = opts.now ?? new Date();
  const capturedAt = opts.capturedAt ?? now.toISOString();
  const at = Date.parse(capturedAt);
  if (!Number.isFinite(at)) throw new Error('The balance date is not valid.');
  if (at - now.getTime() > FUTURE_TOLERANCE_MS) throw new Error('The balance date is in the future.');
  const source = opts.source ?? 'manual';
  const saved = await withWriteLock(async () => {
    if (!(await activeAccount(db, scope, accountId))) throw new Error('Account not found.');
    const row: BalanceSnapshot = {
      id: generateUUID(), user_id: scope, account_id: accountId, amount_paise: amountPaise, captured_at: new Date(at).toISOString(),
      source, reliable: opts.reliable === false ? 0 : 1, source_ref: opts.sourceRef ?? null, created_at: now.toISOString(),
    };
    const res = await db.runAsync(
      `INSERT OR IGNORE INTO account_balance_snapshots (id, user_id, account_id, amount_paise, captured_at, source, reliable, source_ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id, row.user_id, row.account_id, row.amount_paise, row.captured_at, row.source, row.reliable, row.source_ref, row.created_at,
    );
    return res.changes > 0 ? row : null;
  });
  if (saved) notifyAccountDataChanged(scope);
  return saved;
}

/** The newest stated balance of an account (by when it was true, then when it was recorded), or null. */
export async function latestBalance(db: IDatabase, scope: Scope, accountId: string): Promise<BalanceSnapshot | null> {
  return db.getFirstAsync<BalanceSnapshot>(
    `SELECT * FROM account_balance_snapshots WHERE account_id = ? AND ${scopeWhere} ORDER BY captured_at DESC, created_at DESC LIMIT 1`,
    accountId, scope, scope,
  );
}

/** A balance as shown and checked: the newest stated one, moved by the payments tagged to the account since. */
export interface BalanceView extends BalanceSnapshot {
  /** True when payments since the stated balance moved it: the amount is Velnora's estimate. */
  estimated: boolean;
  /** The stated balance it started from, and when that was true. */
  stated_paise: number;
  stated_at: string;
  /** Payments counted since the stated balance. */
  changes: number;
}

export interface CashBalanceView {
  balance: BalanceView | null;
  transactionCount: number;
  monthSpentPaise: number;
}

const cashKey = (scope: Scope) => `cash_balance_${scope ?? 'guest'}`;

function cashSnapshot(value: string | null, scope: Scope): BalanceSnapshot | null {
  if (!value) return null;
  try {
    const data: unknown = JSON.parse(value);
    if (!data || typeof data !== 'object') return null;
    const { amount_paise, captured_at } = data as { amount_paise?: unknown; captured_at?: unknown };
    if (!Number.isSafeInteger(amount_paise) || Number(amount_paise) < 0 || typeof captured_at !== 'string' || !Number.isFinite(Date.parse(captured_at))) return null;
    return { id: cashKey(scope), user_id: scope, account_id: cashKey(scope), amount_paise: Number(amount_paise), captured_at,
      source: 'manual', reliable: 1, source_ref: null, created_at: captured_at };
  } catch { return null; }
}

export async function latestCashBalance(db: IDatabase, scope: Scope): Promise<BalanceSnapshot | null> {
  return cashSnapshot(await new MetadataRepository(db).get(cashKey(scope)), scope);
}

/** One local baseline per person. The balance itself is always derived from transactions. */
export async function setCashBalance(db: IDatabase, scope: Scope, amountPaise: number, now = new Date()): Promise<void> {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0 || amountPaise > MAX_ABS_PAISE || !Number.isFinite(now.getTime())) throw new Error('Enter a valid cash balance.');
  await withWriteLock(() => new MetadataRepository(db).set(cashKey(scope), JSON.stringify({ amount_paise: amountPaise, captured_at: now.toISOString() })));
  notifyAccountDataChanged(scope);
}

/** Called inside the guest-import transaction. A user's existing cash baseline always wins. */
export async function claimGuestCashBalance(db: IDatabase, userId: string): Promise<void> {
  const m = new MetadataRepository(db);
  const guest = await m.get(cashKey(null));
  if (guest && cashSnapshot(guest, null) && !(await m.get(cashKey(userId)))) {
    await m.set(cashKey(userId), guest);
    await m.delete(cashKey(null));
  }
}

export async function deleteCashBalance(db: IDatabase, scope: Scope): Promise<void> {
  await new MetadataRepository(db).delete(cashKey(scope));
}

async function deriveBalance(db: IDatabase, scope: Scope, base: BalanceSnapshot, matchSql: string, matchArgs: (string | null)[], now: Date): Promise<BalanceView> {
  const plain: BalanceView = { ...base, estimated: false, stated_paise: base.amount_paise, stated_at: base.captured_at, changes: 0 };
  const statedBy = base.source_ref?.startsWith('txn:') ? base.source_ref.slice(4) : '';
  const row = await db.getFirstAsync<{ n: number; delta: number | null; last: string | null }>(
    `SELECT COUNT(*) AS n, SUM(CASE WHEN direction = 'income' THEN amount_paise ELSE -amount_paise END) AS delta, MAX(transaction_date) AS last
     FROM transactions WHERE deleted_at IS NULL AND possible_duplicate_of IS NULL AND ${scopeWhere}
       AND ${matchSql} AND transaction_date > ? AND id <> ?`,
    scope, scope, ...matchArgs, base.captured_at, statedBy,
  );
  const n = row?.n ?? 0;
  if (n === 0) return plain;
  const lastMs = Math.min(Date.parse(row?.last ?? ''), now.getTime());
  const asOf = Number.isFinite(lastMs) && lastMs > Date.parse(base.captured_at) ? new Date(lastMs).toISOString() : base.captured_at;
  return { ...plain, amount_paise: base.amount_paise + Number(row?.delta ?? 0), captured_at: asOf, estimated: true, changes: n };
}

const CASH_MATCH = "COALESCE(bank_name, '') = '' AND COALESCE(account_last4, '') = ''";

export async function cashBalance(db: IDatabase, scope: Scope, now = new Date()): Promise<CashBalanceView> {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  const [base, stats] = await Promise.all([
    latestCashBalance(db, scope),
    db.getFirstAsync<{ n: number; spent: number | null }>(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN ${SQL_COUNTS_AS_EXPENSE} AND transaction_date >= ? AND transaction_date < ? THEN amount_paise ELSE 0 END) AS spent
       FROM transactions WHERE deleted_at IS NULL AND ${scopeWhere} AND ${CASH_MATCH}`,
      start, end, scope, scope,
    ),
  ]);
  return { balance: base ? await deriveBalance(db, scope, base, CASH_MATCH, [], now) : null,
    transactionCount: stats?.n ?? 0, monthSpentPaise: stats?.spent ?? 0 };
}

/**
 * The newest stated balance plus money in and minus money out on this account (matched by bank and last 4 digits, the
 * same rule the account list uses) dated after it. Every kind counts, because each moved money in the bank: payments,
 * refunds, transfers, card bills, investments. Not counted: deleted rows, possible duplicates (until resolved), and the
 * payment whose SMS stated the balance (already in it). captured_at becomes the newest of the two, so a recent tagged
 * payment keeps the estimate fresh. Null when no balance was ever stated.
 */
export async function currentBalance(db: IDatabase, scope: Scope, accountId: string, now = new Date()): Promise<BalanceView | null> {
  const base = await latestBalance(db, scope, accountId);
  if (!base) return null;
  const account = await db.getFirstAsync<{ bank_name: string | null; last4: string | null }>('SELECT bank_name, last4 FROM account_profiles WHERE id = ?', accountId);
  if (!account) return { ...base, estimated: false, stated_paise: base.amount_paise, stated_at: base.captured_at, changes: 0 };
  return deriveBalance(db, scope, base, "COALESCE(bank_name, '') = ? AND COALESCE(account_last4, '') = ?", [account.bank_name ?? '', account.last4 ?? ''], now);
}

export async function balanceHistory(db: IDatabase, scope: Scope, accountId: string, limit = 20): Promise<BalanceSnapshot[]> {
  return db.getAllAsync<BalanceSnapshot>(
    `SELECT * FROM account_balance_snapshots WHERE account_id = ? AND ${scopeWhere} ORDER BY captured_at DESC, created_at DESC LIMIT ?`,
    accountId, scope, scope, limit,
  );
}

/** Removes one balance entry the person typed by mistake. Balances read from messages are kept (they are evidence). */
export async function deleteManualBalance(db: IDatabase, scope: Scope, snapshotId: string): Promise<void> {
  const res = await withWriteLock(() => db.runAsync(`DELETE FROM account_balance_snapshots WHERE id = ? AND source = 'manual' AND ${scopeWhere}`, snapshotId, scope, scope));
  if (res.changes === 0) throw new Error('Only a balance you entered yourself can be removed.');
  notifyAccountDataChanged(scope);
}

/** The parts of a parsed bank message that decide whether its balance may be stored as reliable. */
export interface SmsBalanceEvidence {
  balance?: number;
  balanceConfident?: boolean;
  accountRefKind?: 'account' | 'card';
  accountLast4?: string;
  bankName?: string;
}

/**
 * The balance a bank SMS may contribute, in paise, or null. All of these must hold: the message stated the available
 * balance explicitly and only once, it named the bank, and the digits it gave belong to an account (a card number says
 * nothing about which bank account it draws from).
 */
export function smsBalanceCandidate(parsed: SmsBalanceEvidence): number | null {
  if (!parsed.balanceConfident || parsed.balance === undefined || !Number.isFinite(parsed.balance) || parsed.balance < 0) return null;
  if (parsed.accountRefKind !== 'account' || !parsed.accountLast4 || !parsed.bankName) return null;
  const paise = Math.round(parsed.balance * 100);
  return Number.isSafeInteger(paise) ? paise : null;
}

/**
 * After a bank SMS has been recorded: if it clearly stated the available balance of a known account, store that as an
 * SMS-sourced reliable snapshot dated when the message says the payment happened. `account` is the bank and suffix the
 * transaction was stamped with (merges already followed). Returns the snapshot, or null when nothing was stored.
 */
export async function captureSmsBalance(db: IDatabase, scope: Scope, parsed: SmsBalanceEvidence & { transactionDate: string },
  account: { bankName: string | null; last4: string | null }, transactionId: string, now = new Date()): Promise<BalanceSnapshot | null> {
  const paise = smsBalanceCandidate(parsed);
  if (paise === null || !account.bankName || !account.last4) return null;
  const profile = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM account_profiles WHERE merged_into IS NULL AND ${scopeWhere} AND COALESCE(bank_name, '') = ? AND COALESCE(last4, '') = ? LIMIT 1`,
    scope, scope, account.bankName, account.last4,
  );
  if (!profile) return null;
  // A message dated in the future (bad clock or a misread date) is stored as received now rather than dropped.
  const at = Date.parse(parsed.transactionDate);
  const capturedAt = Number.isFinite(at) && at <= now.getTime() + FUTURE_TOLERANCE_MS ? new Date(at).toISOString() : now.toISOString();
  return recordBalance(db, scope, profile.id, paise, { source: 'sms', reliable: true, capturedAt, sourceRef: `txn:${transactionId}`, now });
}
