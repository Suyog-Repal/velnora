import type { IDatabase } from '../db/types.ts';
import { loadNameResolver } from './merchantAliasService.ts';
import { displayName, type StatementRow } from './statementImport.ts';
import { suggestCategory } from './transactionClassifier.ts';

/**
 * Category for a statement row, with how sure we are. Order of trust:
 *  1. a category the person saved for this merchant (merchant alias, per account) -> 'user'
 *  2. what the row itself is (refund, own transfer, cash withdrawal) and the app's merchant rules -> 'high'
 *  3. recognisable bank-charge or interest wording -> 'medium'
 *  4. nothing recognised -> the app's default bucket, 'low'
 * Only the default bucket for an expense is flagged for review: "Other Income" is a real answer for money received.
 * Categories are the app's existing names; none are invented here.
 */
const FALLBACK = new Set(['Other Expenses', 'Other Income']);
const BANK_CHARGES = /\b(?:charges?|chgs?|fees?|gst|sms alert|annual fee|penalty|min(?:imum)? bal(?:ance)? chg)\b/i;
const INTEREST = /\b(?:interest|int\.?\s*(?:cr|credit|paid|pd))\b/i;

export function categorizeRow(row: StatementRow): Pick<StatementRow, 'category' | 'categoryConfidence' | 'needsReview'> {
  const category = suggestCategory({ merchant: row.narration, body: row.narration, direction: row.direction, kind: row.kind });
  if (!FALLBACK.has(category)) return { category, categoryConfidence: 'high', needsReview: false };
  if (row.direction === 'income') {
    return { category, categoryConfidence: INTEREST.test(row.narration) ? 'medium' : 'low', needsReview: false };
  }
  if (BANK_CHARGES.test(row.narration)) return { category, categoryConfidence: 'medium', needsReview: false };
  return { category, categoryConfidence: 'low', needsReview: true };
}

export async function categorizeRows(db: IDatabase, scope: string | null, rows: StatementRow[]): Promise<StatementRow[]> {
  const out: StatementRow[] = [];
  const names = await loadNameResolver(db, scope);
  for (const row of rows) {
    const saved = names.categoryOf({ counterparty: displayName(row.narration) }) ?? names.categoryOf({ counterparty: row.narration });
    // A row the PDF reader itself flagged (uncertain wording, repeated reference, ...) stays flagged whatever its category says,
    // unless the person has set the category themselves.
    const guess = categorizeRow(row);
    out.push(saved
      ? { ...row, category: saved, categoryConfidence: 'user', needsReview: !!row.reviewReasons?.length }
      : { ...row, ...guess, needsReview: guess.needsReview || !!row.reviewReasons?.length });
  }
  return out;
}
