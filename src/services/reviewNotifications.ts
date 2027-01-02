import { MetadataRepository } from '../db/repositories/metadataRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { IDatabase, TransactionEntity } from '../db/types.ts';
import type { Scope } from './categoryService.ts';
import { isGenericMerchant } from './duplicateMatcher.ts';
import { loadNameResolver } from './merchantAliasService.ts';
import type { NamedRow } from './payeeIdentity.ts';
import { isWithinGroupWindow, shouldGroup } from './notificationGrouping.ts';
import { getCategorySuggestions } from './categorySuggestions.ts';
import { evaluateCompleteness, type CompletenessContext, type ReviewField } from './transactionCompleteness.ts';

/**
 * Local "complete your transaction" notifications. `runReviewPass` is the single, idempotent place that decides what
 * should be showing; every trigger (new detection, edit, sync, app resume, background task) just calls it again.
 *
 * Identity is the transaction id: a row in review_notifications means that transaction has been announced, and the row
 * is claimed BEFORE posting, so another source, a replay or a retry can never announce it twice. Swiping a notification
 * away does not bring it back. Once a transaction is resolved its row is removed, so it could be announced again only
 * if it later needs review again.
 *
 * Notifications never affect the ledger. With permission off nothing is claimed, so the transaction waits in the in-app
 * queue and is still announced if permission is granted later.
 */
/** `categories`: up to two one-tap choices; only single-transaction notifications carry them. */
export interface ReviewNotification { transactionId: string; title: string; body: string; categories?: string[] }

export interface ReviewNotifierPort {
  canNotify(): boolean;
  post(notification: ReviewNotification): boolean;
  postSummary(count: number): boolean;
  cancel(transactionId: string): void;
  cancelSummary(): void;
}

export type ReviewNotificationPref = 'all' | 'duplicates' | 'off';
export const REVIEW_PREF_KEY = 'review_notifications_pref';

/** SMS and app notifications for one payment arrive seconds apart; wait so the second can complete or merge the first. */
export const REVIEW_SETTLE_MS = 15_000;
/** More than this at once (a backlog after permission returns, a busy day) becomes one summary, never a burst. */
export const MAX_INDIVIDUAL_NOTIFICATIONS = 3;
/** Android shows at most three actions: two categories plus "More". */
export const MAX_CATEGORY_ACTIONS = 2;

let port: ReviewNotifierPort | null = null;
export function setReviewNotifierPort(next: ReviewNotifierPort | null): void { port = next; }

export async function getReviewPref(db: IDatabase): Promise<ReviewNotificationPref> {
  const value = await new MetadataRepository(db).get(REVIEW_PREF_KEY);
  return value === 'duplicates' || value === 'off' ? value : 'all';
}

export async function setReviewPref(db: IDatabase, pref: ReviewNotificationPref): Promise<void> {
  await new MetadataRepository(db).set(REVIEW_PREF_KEY, pref);
}

/** `canNotify` false: the person chose to be reminded but Android is not letting Velnora post, so say what to do. */
export function reviewPrefLabel(pref: ReviewNotificationPref, canNotify = true): string {
  if (pref !== 'off' && !canNotify) return 'Allow Velnora notifications to receive these';
  return pref === 'all' ? 'On · when a payment needs you' : pref === 'duplicates' ? 'Only possible duplicates' : 'Off · review inside the app';
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** A name for a preview: short, and never anything that looks like an account or reference number. */
function safeName(tx: Pick<TransactionEntity, 'counterparty'>): string | null {
  const name = tx.counterparty.trim();
  if (!name || isGenericMerchant(name) || /\d{5,}/.test(name)) return null;
  return name.length > 28 ? `${name.slice(0, 27).trim()}…` : name;
}

export function describeReview(tx: TransactionEntity, missing: ReviewField[]): { title: string; body: string } {
  const amount = rupees(tx.amount_paise);
  const name = safeName(tx);
  const detected = tx.direction === 'income' ? `${amount} received${name ? ` from ${name}` : ''}.` : `${amount} payment detected${name ? ` at ${name}` : ''}.`;
  if (missing.includes('duplicate')) return { title: 'Check possible duplicate transaction', body: `${amount} may have been recorded twice. Confirm whether it is one payment or two.` };
  if (missing.includes('merchant') && missing.includes('category')) return { title: 'Complete your transaction', body: `${detected} Add who it was for and a category.` };
  if (missing.includes('category')) return { title: 'Complete your transaction', body: `${detected} Add a category to complete your transaction.` };
  if (missing.includes('merchant')) return { title: 'Complete your transaction', body: `${detected} Add who it was for.` };
  if (missing.includes('account')) return { title: 'Which bank was this?', body: `${detected} Choose the bank account so its balance stays up to date.` };
  if (missing.length) return { title: 'Complete missing transaction details', body: `${detected} Some details need checking.` };
  return { title: 'Transaction needs review', body: `${detected} Please check the details.` };
}

const scopeWhere = '(t.user_id = ? OR (t.user_id IS NULL AND ? IS NULL))';

export async function reviewContext(db: IDatabase, scope: Scope, payee: NamedRow): Promise<CompletenessContext> {
  const accounts = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM account_profiles WHERE status = 'confirmed' AND merged_into IS NULL AND (user_id = ? OR (user_id IS NULL AND ? IS NULL))`, scope, scope,
  );
  const category = (await loadNameResolver(db, scope)).categoryOf(payee);
  return { confirmedAccounts: accounts?.n ?? 0, categoryConfirmed: !!category };
}

type ClaimRow = { transaction_id: string; state: 'posted' | 'summarized'; notified_at: string; reason: string; status: string | null; deleted_at: string | null; present: number | null; user_id: string | null };

/** Removes what should no longer be showing, then announces what has become due. Safe to call at any time, any number of times. */
export async function runReviewPass(db: IDatabase, scope: Scope, options: { now?: number } = {}): Promise<void> {
  const notifier = port;
  if (!notifier) return;
  const now = options.now ?? Date.now();
  const pref = await getReviewPref(db);

  await withWriteLock(async () => {
    const claims = await db.getAllAsync<ClaimRow>(
      `SELECT r.transaction_id, r.state, r.notified_at, r.reason, t.verification_status AS status, t.deleted_at, t.user_id, CASE WHEN t.id IS NULL THEN NULL ELSE 1 END AS present
       FROM review_notifications r LEFT JOIN transactions t ON t.id = r.transaction_id`,
    );
    let summarized = 0;
    // Announced within the grouping window and still showing: a new arrival joins these instead of stacking.
    const recentPosted: string[] = [];
    let recentSummarized = 0;
    for (const claim of claims) {
      const gone = claim.present === null || claim.deleted_at !== null || claim.status !== 'needs_review';
      const unwanted = pref === 'off' || (pref === 'duplicates' && !claim.reason.split(',').includes('duplicate'));
      if (!gone && !unwanted) {
        if ((claim.user_id ?? null) === scope) {
          if (claim.state === 'summarized') summarized += 1;
          if (isWithinGroupWindow(claim.notified_at, now)) { if (claim.state === 'posted') recentPosted.push(claim.transaction_id); else recentSummarized += 1; }
        }
        continue;
      }
      if (claim.state === 'posted') notifier.cancel(claim.transaction_id);
      await db.runAsync('DELETE FROM review_notifications WHERE transaction_id = ?', claim.transaction_id);
    }
    if (summarized === 0) notifier.cancelSummary();

    if (pref === 'off' || !notifier.canNotify()) return;

    const settledBefore = new Date(now - REVIEW_SETTLE_MS).toISOString();
    const rows = await db.getAllAsync<TransactionEntity>(
      `SELECT t.* FROM transactions t
       WHERE t.deleted_at IS NULL AND t.verification_status = 'needs_review' AND t.capture_source IN ('sms', 'notification')
         AND ${scopeWhere} AND t.created_at <= ?
         AND NOT EXISTS (SELECT 1 FROM review_notifications r WHERE r.transaction_id = t.id)
       ORDER BY t.created_at DESC`,
      scope, scope, settledBefore,
    );
    const due: { tx: TransactionEntity; missing: ReviewField[] }[] = [];
    const names = await loadNameResolver(db, scope);
    for (const row of rows) {
      const tx = names.show(row);
      const { missing } = evaluateCompleteness(tx, await reviewContext(db, scope, tx));
      if (pref === 'duplicates' && !missing.includes('duplicate')) continue;
      due.push({ tx, missing });
    }
    if (due.length === 0) return;

    const claim = (id: string, state: 'posted' | 'summarized', missing: ReviewField[]) => db.runAsync(
      'INSERT OR IGNORE INTO review_notifications (transaction_id, state, reason, notified_at) VALUES (?, ?, ?, ?)', id, state, missing.join(','), new Date(now).toISOString(),
    );
    if (shouldGroup({ due: due.length, summarized, recentlyAnnounced: recentPosted.length + recentSummarized, maxIndividual: MAX_INDIVIDUAL_NOTIFICATIONS })) {
      for (const { tx, missing } of due) await claim(tx.id, 'summarized', missing);
      if (!notifier.postSummary(due.length + summarized + recentPosted.length)) {
        for (const { tx } of due) await db.runAsync('DELETE FROM review_notifications WHERE transaction_id = ?', tx.id);
        return;
      }
      // The recent single notifications are now part of the summary: replace them, do not leave both showing.
      for (const id of recentPosted) {
        notifier.cancel(id);
        await db.runAsync("UPDATE review_notifications SET state = 'summarized' WHERE transaction_id = ?", id);
      }
      return;
    }
    for (const { tx, missing } of due) {
      const claimed = await claim(tx.id, 'posted', missing);
      if (claimed.changes === 0) continue;
      const categories = await suggestionsFor(db, scope, tx, missing);
      const shown = notifier.post({ transactionId: tx.id, ...describeReview(tx, missing), categories });
      if (!shown) await db.runAsync('DELETE FROM review_notifications WHERE transaction_id = ?', tx.id);
    }
  });
}

/** One-tap categories make sense only when the category is what is missing and no duplicate must be settled first. */
async function suggestionsFor(db: IDatabase, scope: Scope, tx: TransactionEntity, missing: ReviewField[]): Promise<string[]> {
  if (!missing.includes('category') || missing.includes('duplicate')) return [];
  try { return await getCategorySuggestions(db, scope, tx, { limit: MAX_CATEGORY_ACTIONS }); } catch { return []; }
}

/** Sign-out: this account's notifications must not stay on the device. */
export async function clearReviewNotifications(db: IDatabase, scope: Scope): Promise<void> {
  const notifier = port;
  if (!notifier) return;
  await withWriteLock(async () => {
    const claims = await db.getAllAsync<{ transaction_id: string; state: string }>(
      `SELECT r.transaction_id, r.state FROM review_notifications r JOIN transactions t ON t.id = r.transaction_id WHERE ${scopeWhere}`, scope, scope,
    );
    for (const claim of claims) {
      if (claim.state === 'posted') notifier.cancel(claim.transaction_id);
      await db.runAsync('DELETE FROM review_notifications WHERE transaction_id = ?', claim.transaction_id);
    }
    if (claims.length) notifier.cancelSummary();
  });
}

export function cancelReviewNotification(transactionId: string): void {
  port?.cancel(transactionId);
}
