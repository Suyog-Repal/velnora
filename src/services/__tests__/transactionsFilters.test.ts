import assert from 'node:assert/strict';
import { applyScheme, contrastRatio, palette, themeColors } from '../../../tokens.ts';
import { categoryChips, keepCategoryOnTypeChange, accountChipLabel, accountCounts, filterTransactionList, transactionAccountId, CASH_ACCOUNT, toggleAccountDraft, validAccountSelection } from '../../screens/transactionsFilters.ts';
import type { CategoryView } from '../categoryService.ts';
import type { AccountProfile } from '../accountService.ts';
import type { TransactionEntity } from '../../db/types.ts';

const categories: CategoryView[] = [
  { id: 'food', name: 'Food & Dining', type: 'expense', icon: 'Utensils', color: '#F97316', isCustom: false },
  { id: 'salary', name: 'Salary', type: 'income', icon: 'Briefcase', color: '#07865F', isCustom: false },
  { id: 'investment-income', name: 'Investment', type: 'income', icon: 'TrendingUp', color: '#0EA5E9', isCustom: false },
  { id: 'custom', name: 'my hobbies', type: 'expense', icon: 'Sparkles', color: '#8B5CF6', isCustom: true },
];
const account = (id: string, bank_name: string, last4: string | null, bank_key: string | null = null): AccountProfile => ({
  id, bank_name, last4, bank_key, user_id: 'u', label: null, status: 'confirmed', merged_into: null, created_at: '', updated_at: '',
});
const accounts = [account('sbi', 'SBI', '4823', 'sbi'), account('hdfc', 'HDFC Bank', '1234', 'hdfc'), account('axis', 'Axis Bank', '7777', 'axis'), account('icici', 'ICICI Bank', '4567', 'icici')];
const tx = (id: string, p: Partial<TransactionEntity> = {}): TransactionEntity => ({
  id, user_id: 'u', amount: 10, amount_paise: 1000, direction: 'expense', counterparty: 'Shop', category_id: 'food', category: 'Food & Dining', description: '', transaction_date: '2026-12-10T12:00:00Z', source: 'manual', reference_id: null, fingerprint: null, sync_status: 'synced', server_version: 1, deleted_at: null, created_at: '', updated_at: '', bank_name: null, account_last4: null, ...p,
} as TransactionEntity);
const rows = [
  tx('a', { bank_name: 'SBI', account_last4: '4823' }),
  tx('b', { bank_name: 'HDFC Bank', account_last4: '1234' }),
  tx('c'),
  tx('d', { direction: 'income', category: 'Salary', category_id: 'salary', bank_name: 'SBI', account_last4: '4823' }),
  tx('e', { presentation_kind: 'investment', category: 'Other Expenses', category_id: null, bank_name: 'SBI', account_last4: '4823' }),
  tx('f', { direction: 'income', category: 'Investment', category_id: 'investment-income' }),
];

{
  const all = categoryChips(categories, rows, 'all');
  assert.equal(all.length, 5, 'unused custom category still appears');
  assert.equal(categoryChips([...categories, { ...categories[0], id: 'food-copy' }], rows, 'all').filter((c) => c.name === 'Food & Dining').length, 2, 'distinct category IDs remain visible');
  assert.deepEqual(all.map((c) => c.label), ['Food and dining', 'Investment · Income', 'Investment · Expense', 'My Hobbies', 'Salary']);
  assert.deepEqual(categoryChips(categories, rows, 'expense').map((c) => c.id), ['food', 'custom', 'reserved-investment']);
  assert.deepEqual(categoryChips(categories, rows, 'income').map((c) => c.id), ['investment-income', 'salary']);
  assert.ok(!categoryChips(categories, rows.filter((r) => r.id !== 'e'), 'expense').some((c) => c.id === 'reserved-investment'));
  assert.equal(keepCategoryOnTypeChange('food', categoryChips(categories, rows, 'expense')), 'food');
  assert.equal(keepCategoryOnTypeChange('food', categoryChips(categories, rows, 'income')), null);
  assert.equal(keepCategoryOnTypeChange(null, all), null);
}

{
  assert.equal(accountChipLabel([], accounts), 'Account');
  assert.equal(accountChipLabel(['sbi'], accounts), 'SBI ··4823');
  assert.equal(accountChipLabel([CASH_ACCOUNT], accounts), 'Cash or other');
  for (const n of [2, 3, 4]) assert.equal(accountChipLabel(accounts.slice(0, n).map((a) => a.id), accounts), `${n} accounts`);
  assert.deepEqual(toggleAccountDraft([], 'sbi'), ['sbi']);
  assert.deepEqual(toggleAccountDraft(['sbi'], 'sbi'), []);
  let applied = ['sbi'];
  const draft = toggleAccountDraft([...applied], 'hdfc');
  assert.deepEqual(draft, ['sbi', 'hdfc']);
  assert.deepEqual(applied, ['sbi'], 'closing without Apply discards the draft');
  applied = draft;
  assert.deepEqual(applied, ['sbi', 'hdfc'], 'Apply commits the draft');
  const clearedDraft: string[] = [];
  assert.deepEqual(applied, ['sbi', 'hdfc'], 'Clear all remains a draft until Apply');
  applied = clearedDraft;
  assert.deepEqual(applied, []);
  assert.deepEqual(validAccountSelection(['sbi', CASH_ACCOUNT, 'deleted'], accounts), ['sbi', CASH_ACCOUNT]);
  assert.equal(transactionAccountId(rows[2], accounts), CASH_ACCOUNT);
  assert.equal(transactionAccountId(rows[0], accounts), 'sbi');
  assert.notEqual(transactionAccountId(tx('unknown', { bank_name: 'Unknown', account_last4: '9999' }), accounts), CASH_ACCOUNT);
}

{
  const common = { type: 'all' as const, category: null, query: '' };
  assert.deepEqual(filterTransactionList(rows, common).map((r) => r.id), rows.map((r) => r.id), 'no-filter baseline remains unchanged');
  assert.deepEqual(filterTransactionList(rows, { ...common, selectedAccounts: ['sbi'], accounts }).map((r) => r.id), ['a', 'd', 'e']);
  assert.deepEqual(filterTransactionList(rows, { ...common, selectedAccounts: [CASH_ACCOUNT], accounts }).map((r) => r.id), ['c', 'f']);
  assert.deepEqual(filterTransactionList([...rows, tx('unknown', { bank_name: 'Unknown', account_last4: '9999' })], { ...common, selectedAccounts: [CASH_ACCOUNT], accounts }).map((r) => r.id), ['c', 'f']);
  assert.deepEqual(filterTransactionList(rows, { type: 'expense', category: categoryChips(categories, rows, 'expense')[0], query: 'shop', from: '2026-12-10', to: '2026-12-10', selectedAccounts: ['sbi'], accounts }).map((r) => r.id), ['a']);
  assert.deepEqual(filterTransactionList(rows, { ...common, category: categoryChips(categories, rows, 'all').find((c) => c.id === 'reserved-investment')! }).map((r) => r.id), ['e']);
  const filteredElsewhere = filterTransactionList(rows, { type: 'expense', category: null, query: '', from: '2026-12-10', to: '2026-12-10' });
  const counts = accountCounts(filteredElsewhere, accounts);
  assert.equal(counts.get('sbi'), 2);
  assert.equal(counts.get('hdfc'), 1);
  assert.equal(counts.get(CASH_ACCOUNT), 1);
}

for (const dark of [false, true]) {
  applyScheme(dark);
  const c = themeColors(dark);
  for (const [ink, background] of [[c.text, c.card], [c.muted, c.canvas], [palette.onNavy, palette.purpleFill], [palette.accentText, palette.emeraldSoft]]) {
    assert.ok(contrastRatio(ink, background) >= 4.5, `${dark ? 'dark' : 'light'} ${ink} on ${background}: ${contrastRatio(ink, background)}`);
  }
  assert.ok(contrastRatio(palette.checkboxBorder, c.canvas) >= 3);
  assert.ok(contrastRatio(palette.checkboxBorder, c.card) >= 3);
}
console.log('ok: Transactions category, account and contrast filters');
