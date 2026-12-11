import type { IDatabase } from '../db/types.ts';

export const reservedCategories = {
  investment: { id: 'reserved-investment', name: 'Investment', chip: 'Investment', icon: 'TrendingUp', color: '#6252B8' },
  card_bill: { id: 'reserved-card-bill', name: 'Credit card payment', chip: 'Card bill', icon: 'CreditCard', color: '#596A82' },
} as const;

export type Classification = keyof typeof reservedCategories;

export function displayCategory(tx: { category: string; presentation_kind?: Classification }): string {
  return tx.presentation_kind ? reservedCategories[tx.presentation_kind].name : tx.category;
}

export async function loadClassifications(db: IDatabase, scope: string | null): Promise<Map<string, Classification>> {
  const rows = await db.getAllAsync<{ id: string; classification: Classification }>(
    'SELECT id, classification FROM v_transaction_presentation WHERE user_id IS ?', scope,
  );
  return new Map(rows.map((row) => [row.id, row.classification]));
}


// Resolve while the classification still exists, before its removal clears the snapshot.
export async function restorableCategory(db: IDatabase, tx: { id: string; category: string; category_id: string | null; direction: 'income' | 'expense' }) {
  const history = await db.getFirstAsync<{ previous_category_id: string | null; previous_category: string }>(
    'SELECT previous_category_id, previous_category FROM transaction_category_history WHERE transaction_id = ?', tx.id,
  );
  if (!history) return { category: tx.category, category_id: tx.category_id };
  if (!history.previous_category_id) return { category: history.previous_category, category_id: null };
  const stored = await db.getFirstAsync<{ name: string }>('SELECT name FROM categories WHERE id = ?', history.previous_category_id);
  if (stored) return { category: stored.name, category_id: history.previous_category_id };
  const fallback = tx.direction === 'expense' ? { name: 'Other Expenses', id: 'cat-other-exp' } : { name: 'Other Income', id: 'cat-other-inc' };
  const row = await db.getFirstAsync<{ id: string }>('SELECT id FROM categories WHERE id = ?', fallback.id);
  return { category: fallback.name, category_id: row?.id ?? null };
}
