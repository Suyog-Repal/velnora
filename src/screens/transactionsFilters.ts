import type { TransactionEntity } from '../db/types.ts';
import type { CategoryView } from '../services/categoryService.ts';
import type { AccountProfile } from '../services/accountService.ts';
import { matchesLinkedName } from '../services/payeeIdentity.ts';
import { inDateRange } from '../services/dateUtils.ts';
import { reservedCategories, displayCategory } from '../ui/transactionPresentation.ts';
import { categoryLabel, toTitleCase } from '../utils/format.ts';
import { bankByKey, resolveBankKey } from '../services/bankRegistry.ts';

export type TransactionTypeFilter = 'all' | 'expense' | 'income';
export type CategoryChip = Pick<CategoryView, 'id' | 'name' | 'type' | 'icon' | 'color'> & { label: string; reserved?: boolean };
export const CASH_ACCOUNT = 'cash-or-other';
const UNKNOWN_ACCOUNT = 'unknown-account';

const norm = (value: string | null | undefined) => (value ?? '').trim().toLocaleLowerCase();
const shownCategory = (name: string, custom: boolean) => custom
  ? toTitleCase(name.replace(/\s*&\s*/g, ' and ')) : categoryLabel(name);

export function categoryChips(categories: CategoryView[], transactions: TransactionEntity[], type: TransactionTypeFilter): CategoryChip[] {
  const seen = new Set<string>();
  const ordinary = categories.filter((category) => {
    if ((type !== 'all' && category.type !== type) || seen.has(category.id)) return false;
    seen.add(category.id);
    return true;
  })
    .map((category) => ({ ...category, label: shownCategory(category.name, category.isCustom) }));
  const reserved = Object.values(reservedCategories).filter((category) =>
    type !== 'income' && transactions.some((tx) => !tx.deleted_at && tx.direction === 'expense' &&
      tx.presentation_kind === (category.id === reservedCategories.investment.id ? 'investment' : 'card_bill')))
    .map((category) => ({ ...category, type: 'expense' as const, label: categoryLabel(category.name), reserved: true }));
  const order = (a: CategoryChip, b: CategoryChip) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
  const all = type === 'expense' ? [...ordinary.sort(order), ...reserved.sort(order)] : [...ordinary, ...reserved].sort(order);
  if (type === 'all') {
    const counts = new Map<string, number>();
    all.forEach((chip) => counts.set(norm(chip.label), (counts.get(norm(chip.label)) ?? 0) + 1));
    return all.map((chip) => counts.get(norm(chip.label))! > 1 ? { ...chip, label: `${chip.label} · ${chip.type === 'income' ? 'Income' : 'Expense'}` } : chip);
  }
  return all;
}

export function keepCategoryOnTypeChange(selected: string | null, next: CategoryChip[]): string | null {
  return selected && next.some((chip) => chip.id === selected) ? selected : null;
}

export function accountIdentity(bankName: string | null | undefined, last4: string | null | undefined): string {
  return `${norm(bankName)}|${norm(last4)}`;
}

function accountLookup(accounts: AccountProfile[]): Map<string, string> {
  return new Map(accounts.map((account) => [accountIdentity(account.bank_name, account.last4), account.id]));
}

function resolvedAccountId(tx: Pick<TransactionEntity, 'bank_name' | 'account_last4'>, lookup: Map<string, string>): string {
  if (!tx.bank_name && !tx.account_last4) return CASH_ACCOUNT;
  return lookup.get(accountIdentity(tx.bank_name, tx.account_last4)) ?? UNKNOWN_ACCOUNT;
}

export function transactionAccountId(tx: Pick<TransactionEntity, 'bank_name' | 'account_last4'>, accounts: AccountProfile[]): string {
  return resolvedAccountId(tx, accountLookup(accounts));
}

export function validAccountSelection(selected: readonly string[], accounts: AccountProfile[]): string[] {
  const ids = new Set(accounts.map((account) => account.id));
  return selected.filter((id) => id === CASH_ACCOUNT || ids.has(id));
}

export function filterTransactionList(items: TransactionEntity[], filters: {
  type: TransactionTypeFilter; category: CategoryChip | null; legacyCategory?: string | null;
  query: string; from?: string | null; to?: string | null; accounts?: AccountProfile[]; selectedAccounts?: readonly string[];
}): TransactionEntity[] {
  const q = norm(filters.query);
  const selected = filters.selectedAccounts ?? [];
  const accounts = filters.accounts ?? [];
  const lookup = selected.length ? accountLookup(accounts) : null;
  const selectedSet = new Set(selected);
  return items.filter((tx) => {
    if (tx.deleted_at || (filters.type !== 'all' && tx.direction !== filters.type) || !inDateRange(tx.transaction_date, filters.from, filters.to)) return false;
    if (filters.category) {
      const chip = filters.category;
      if (chip.reserved) {
        if (tx.presentation_kind !== (chip.id === reservedCategories.investment.id ? 'investment' : 'card_bill')) return false;
      } else if (tx.presentation_kind || tx.direction !== chip.type || (tx.category_id ? tx.category_id !== chip.id : norm(tx.category) !== norm(chip.name))) return false;
    } else if (filters.legacyCategory && norm(displayCategory(tx)) !== norm(filters.legacyCategory)) return false;
    if (q && !toTitleCase(tx.counterparty).toLocaleLowerCase().includes(q) && !matchesLinkedName(tx, q) && !(tx.description ?? '').toLocaleLowerCase().includes(q) && !displayCategory(tx).toLocaleLowerCase().includes(q)) return false;
    return !lookup || selectedSet.has(resolvedAccountId(tx, lookup));
  });
}

export function accountCounts(items: TransactionEntity[], accounts: AccountProfile[]): Map<string, number> {
  const counts = new Map<string, number>([[CASH_ACCOUNT, 0], ...accounts.map((account) => [account.id, 0] as [string, number])]);
  const lookup = accountLookup(accounts);
  for (const tx of items) {
    const id = resolvedAccountId(tx, lookup);
    if (counts.has(id)) counts.set(id, counts.get(id)! + 1);
  }
  return counts;
}

export function accountChipLabel(selected: readonly string[], accounts: AccountProfile[]): string {
  if (selected.length === 0) return 'Account';
  if (selected.length > 1) return `${selected.length} accounts`;
  if (selected[0] === CASH_ACCOUNT) return 'Cash or other';
  const account = accounts.find((item) => item.id === selected[0]);
  if (!account) return 'Account';
  const short = bankByKey(account.bank_key ?? resolveBankKey(account.bank_name))?.short ?? account.bank_name ?? 'Bank';
  return `${short}${account.last4 ? ` ··${account.last4}` : ''}`;
}

export function toggleAccountDraft(draft: readonly string[], id: string): string[] {
  return draft.includes(id) ? draft.filter((value) => value !== id) : [...draft, id];
}
