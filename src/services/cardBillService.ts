/**
 * Credit-card bill payments. A card purchase is spending when it is made; paying the card bill from the bank later only
 * repays the card, so counting it again would double the spending.
 */
import { TransactionRepository } from '../db/repositories/transactionRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { IDatabase } from '../db/types.ts';
import type { Scope } from './categoryService.ts';
import { InvestTxnError as MarkError, isSplit, loadLedger } from '../investments/txnService.ts';

export { MarkError };

/**
 * Paying a credit-card bill from the bank repays a debt: the purchases were already counted when made. Marking it
 * sets the payment's kind to an own transfer (an existing, synced field the person can already change), so it is never a
 * second expense, and remembers the reason locally so it reads "Card bill payment".
 */
export async function markCardBillPayment(db: IDatabase, scope: Scope, transactionId: string, now = new Date()): Promise<void> {
  const t = await loadLedger(db, scope, transactionId);
  if (t.deleted_at) throw new MarkError('This transaction was deleted.');
  if (t.direction !== 'expense') throw new MarkError('Only money paid out can be a card bill payment.');
  if (await db.getFirstAsync('SELECT 1 AS x FROM investment_txn_links WHERE transaction_id = ?', transactionId)) throw new MarkError('This payment is recorded as an investment. Remove that first.');
  if (await isSplit(db, transactionId)) throw new MarkError('A split expense cannot be a card bill payment. Remove the split first.');
  if ((t.txn_kind ?? 'payment') !== 'transfer') await new TransactionRepository(db).update(transactionId, { txn_kind: 'transfer' });
  await withWriteLock(() => db.runAsync('INSERT OR REPLACE INTO transaction_marks (transaction_id, user_id, mark, created_at) VALUES (?, ?, ?, ?)', transactionId, scope, 'card_bill_payment', now.toISOString()));
}

/** Back to an ordinary payment. */
export async function unmarkCardBillPayment(db: IDatabase, scope: Scope, transactionId: string): Promise<void> {
  const t = await loadLedger(db, scope, transactionId);
  await withWriteLock(() => db.runAsync('DELETE FROM transaction_marks WHERE transaction_id = ?', transactionId));
  if (!t.deleted_at && t.txn_kind === 'transfer') await new TransactionRepository(db).update(transactionId, { txn_kind: 'payment' });
}

export async function isCardBillPayment(db: IDatabase, transactionId: string): Promise<boolean> {
  return !!(await db.getFirstAsync("SELECT 1 AS x FROM transaction_marks WHERE transaction_id = ? AND mark = 'card_bill_payment'", transactionId));
}
