import { captureOverall, groupCategories, merchantGroups } from '../../ui/profileDisplayModel.ts';
import { resolvePaymentAppLogo } from '../../ui/paymentAppLogoModel.ts';
import { analyticsPresetRange, compactRangeLabel, validateRange } from '../../services/dateUtils.ts';
import type { CategoryView } from '../../services/categoryService.ts';
import type { HealthRow } from '../../services/captureHealth.ts';
import type { MerchantAlias } from '../../services/merchantAliasService.ts';
import { budgetBarPercent, flowProportions, overviewAxis, showChartTick, summarizeBudgets, toggleCategory } from '../../ui/dashboardModel.ts';
import { compactAmount } from '../../ui/displayModel.ts';
import { validExpectedDraft, validGroupDraft, validPersonName } from '../../ui/formModel.ts';
import { progressFor, NEAR_LIMIT_PERCENT, type Budget } from '../../services/budgetService.ts';
import { summarize } from '../../services/cashFlowService.ts';
import { isNonSpending } from '../../services/ledgerRules.ts';
import { recordDateLabel } from '../../ui/recordDate.ts';
import { resolveBankLogo } from '../../ui/bankLogoModel.ts';
import { splitResultLines } from '../../ui/splitDisplay.ts';
import { buildExpectedReminderMessage } from '../../services/upiLinks.ts';
import { amountDisplay, dueDisplay, reminderTone } from '../../ui/displayModel.ts';
import { friendExpenseEffect } from '../../ui/splitDisplay.ts';
import { SELF } from '../../services/splitMath.ts';
import assert from 'node:assert/strict';
import { KEEP_UPPERCASE, categoryLabel, toTitleCase } from '../format.ts';
import { dayHeader, dayNetLabel, dayNetPaise, relativeDay, rowModel, signedAmount, sourceTag, syncState, timeOfDay } from '../../components/transactionRowModel.ts';
import type { TransactionEntity } from '../../db/types.ts';
import { payeeAvatarTint, payeeInitials } from '../../components/payeeRowModel.ts';
import { netCaption, summaryAmount, transactionCount } from '../../components/summaryCardModel.ts';
import { aggregatePeople, payeeDisplayKey, personTransactions } from '../../services/peopleService.ts';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`✓ ${name}`); };

test('names: upper and lower case become title case', () => {
  assert.equal(toTitleCase('PRADNYA REPAL'), 'Pradnya Repal');
  assert.equal(toTitleCase('night canteen'), 'Night Canteen');
  assert.equal(toTitleCase('SUSHANT ANIL REPAL'), 'Sushant Anil Repal');
  assert.equal(toTitleCase('aNiL sOpAn'), 'Anil Sopan');
});

test('names: empty, null and extra spaces', () => {
  assert.equal(toTitleCase(''), '');
  assert.equal(toTitleCase('   '), '');
  assert.equal(toTitleCase(null), '');
  assert.equal(toTitleCase(undefined), '');
  assert.equal(toTitleCase('  night    CANTEEN  '), 'Night Canteen');
  assert.equal(toTitleCase('A'), 'A');
});

test('names: a capital after hyphens and apostrophes', () => {
  assert.equal(toTitleCase("O'NEIL-SMITH"), "O'Neil-Smith");
  assert.equal(toTitleCase("d'souza"), "D'Souza");
  assert.equal(toTitleCase('jean-luc'), 'Jean-Luc');
  assert.equal(toTitleCase('D’SOUZA'), 'D’Souza', 'a curly apostrophe is treated like a straight one');
  assert.equal(toTitleCase("ANIL'S SHOP"), "Anil'S Shop");
  assert.equal(toTitleCase('anil’s cafe'), 'Anil’S Cafe');
  assert.equal(toTitleCase("DON'T"), "Don'T");
});

test('names: listed acronyms display consistently across input casing', () => {
  const required = ['UPI', 'SBI', 'HDFC', 'ICICI', 'BOB', 'ATM', 'EMI', 'SIP', 'SPCE', 'SPIT', 'IRCTC', 'KFC'];
  for (const acronym of required) assert.ok(KEEP_UPPERCASE.includes(acronym));
  for (const acronym of KEEP_UPPERCASE) {
    assert.equal(toTitleCase(`${acronym} PAYMENT`), `${acronym} Payment`);
    assert.equal(toTitleCase(`${acronym.toLowerCase()}-payment`), `${acronym}-Payment`);
  }
  assert.equal(toTitleCase('SBI ATM WITHDRAWAL'), 'SBI ATM Withdrawal');
  assert.equal(toTitleCase('HDFC (EMI)'), 'HDFC (EMI)');
  assert.equal(toTitleCase('UPIDEMO'), 'Upidemo', 'only whole words on the list');
  assert.equal(toTitleCase('UBER INDIA SYSTE'), 'Uber India Syste');
});

test('payee initials use the first letter of the first and last words', () => {
  assert.equal(payeeInitials('Anita'), 'A');
  assert.equal(payeeInitials('Pradnya Repal'), 'PR');
  assert.equal(payeeInitials('Sushant Anil Repal'), 'SR');
  assert.equal(payeeInitials('123Anil !Repal'), 'AR');
  assert.equal(payeeInitials('123'), '');
  assert.equal(payeeInitials(''), '');
});

test('payee avatar tint is stable for the formatted name in both themes', () => {
  const name = toTitleCase('HOTEL ULHAS');
  assert.deepEqual(payeeAvatarTint(name, false), payeeAvatarTint(toTitleCase('Hotel Ulhas'), false));
  assert.deepEqual(payeeAvatarTint(name, true), payeeAvatarTint(toTitleCase('Hotel Ulhas'), true));
  assert.notDeepEqual(payeeAvatarTint(name, false), payeeAvatarTint(name, true));
});

test('category labels: sentence case and "and" instead of "&"', () => {
  assert.equal(categoryLabel('Food & Dining'), 'Food and dining');
  assert.equal(categoryLabel('Other Expenses'), 'Other expenses');
  assert.equal(categoryLabel('Other Income'), 'Other income');
  assert.equal(categoryLabel('family'), 'Family');
  assert.equal(categoryLabel('Bills & Utilities'), 'Bills and utilities');
  assert.equal(categoryLabel('Food&Dining'), 'Food and dining');
  assert.equal(categoryLabel('  SIP   investments '), 'SIP investments');
  assert.equal(categoryLabel(''), '');
});

const tx = (p: Partial<TransactionEntity>): TransactionEntity => ({
  id: 't', user_id: 'u1', amount: 10, amount_paise: 1000, direction: 'expense', counterparty: 'NIGHT CANTEEN', category: 'Food & Dining',
  transaction_date: '2026-12-08T10:00:00.000Z', source: 'manual', sync_status: 'synced', created_at: '', updated_at: '', ...p,
} as TransactionEntity);

test('payee grouping, search keys and history share display casing without rewriting names', () => {
  const transactions = [
    tx({ id: '1', counterparty: 'HOTEL ULHAS', direction: 'income' }),
    tx({ id: '2', counterparty: ' Hotel   Ulhas ' }),
  ];
  const people = aggregatePeople(transactions);
  assert.equal(people.length, 1);
  assert.equal(people[0].name, 'Hotel Ulhas');
  assert.equal(people[0].rawName, 'HOTEL ULHAS');
  assert.ok(people[0].key.includes(payeeDisplayKey('hOtEL')));
  assert.equal(people[0].incomingPaise, 1000);
  assert.equal(people[0].outgoingPaise, 1000);
  assert.deepEqual(personTransactions(transactions, people[0].key), transactions);
  assert.equal(transactions[1].counterparty, ' Hotel   Ulhas ');
});

test('source tag: payment app, SMS, statement, manual with or without a payment method', () => {
  assert.deepEqual(sourceTag(tx({ detected_via: ['payment_notification'], payment_app: 'gpay' })), { label: 'Google Pay', kind: 'neutral' });
  assert.deepEqual(sourceTag(tx({ detected_via: ['payment_notification'], payment_app: 'PhonePe' })), { label: 'PhonePe', kind: 'neutral' });
  assert.deepEqual(sourceTag(tx({ detected_via: ['sms'] })), { label: 'SMS', kind: 'sms' });
  assert.deepEqual(sourceTag(tx({ source: 'sms' })), { label: 'SMS', kind: 'sms' });
  assert.deepEqual(sourceTag(tx({ detected_via: ['csv_import'] })), { label: 'Statement', kind: 'neutral' });
  assert.deepEqual(sourceTag(tx({})), { label: 'Manual', kind: 'neutral' });
  assert.deepEqual(sourceTag(tx({ payment_method: 'upi' })), { label: 'UPI', kind: 'neutral' });
  assert.deepEqual(sourceTag(tx({ payment_method: 'cash' })), { label: 'Cash', kind: 'neutral' });
});

test('sync state: synced is quiet, failed and pending are told apart, guests never show one', () => {
  assert.equal(syncState(tx({ sync_status: 'synced' })), 'synced');
  assert.equal(syncState(tx({ sync_status: 'pending_create' })), 'pending');
  assert.equal(syncState(tx({ sync_status: 'pending_update' })), 'pending');
  assert.equal(syncState(tx({ sync_status: 'failed' })), 'failed');
  assert.equal(syncState(tx({ sync_status: 'pending_create', user_id: null })), 'synced');
});

test('amounts: true minus for money out, plus for money in, Indian grouping', () => {
  assert.equal(signedAmount('expense', 128500), '−₹1,285');
  assert.equal(signedAmount('income', 1266000), '+₹12,660');
  assert.equal(signedAmount('expense', 21150), '−₹211.50');
  assert.equal(signedAmount('income', 12345678), '+₹1,23,456.78');
});

test('day headers and compact dates', () => {
  const now = new Date(2026, 11, 8, 15, 0);
  assert.equal(dayHeader(new Date(2026, 11, 8, 9, 0).toISOString(), now), 'Today · 8 Dec');
  assert.equal(dayHeader(new Date(2026, 11, 7, 23, 0).toISOString(), now), 'Yesterday · 7 Dec');
  assert.equal(dayHeader(new Date(2026, 11, 6, 12, 0).toISOString(), now), 'Sunday · 6 Dec');
  assert.equal(dayHeader(new Date(2025, 11, 31, 12, 0).toISOString(), now), 'Wednesday · 31 Dec 2025');
  assert.equal(relativeDay(new Date(2026, 11, 8, 1, 0).toISOString(), now), 'Today');
  assert.equal(relativeDay(new Date(2026, 11, 7, 1, 0).toISOString(), now), 'Yesterday');
  assert.equal(relativeDay(new Date(2026, 11, 6, 1, 0).toISOString(), now), '6 Dec');
  assert.equal(timeOfDay(new Date(2026, 11, 8, 0, 5).toISOString()), '12:05 am');
  assert.equal(timeOfDay(new Date(2026, 11, 8, 21, 41).toISOString()), '9:41 pm');
});

test('day net: income minus spending, green only when money came in overall', () => {
  const rows = [tx({ direction: 'income', amount_paise: 50000 }), tx({ amount_paise: 12500 }), tx({ amount_paise: 99900, deleted_at: 'x' })];
  assert.equal(dayNetPaise(rows), 37500);
  assert.deepEqual(dayNetLabel(37500), { text: 'Net +₹375', positive: true });
  assert.deepEqual(dayNetLabel(-12000), { text: 'Net −₹120', positive: false });
  assert.deepEqual(dayNetLabel(0), { text: 'Net ₹0', positive: false });
});

test('row model formats the stored values without changing them', () => {
  const t = tx({ counterparty: 'PRADNYA REPAL', category: 'Food & Dining', direction: 'income', amount_paise: 1266000 });
  const m = rowModel(t);
  assert.deepEqual([m.name, m.category, m.amount, m.direction], ['Pradnya Repal', 'Food and dining', '+₹12,660', 'income']);
  assert.equal(t.counterparty, 'PRADNYA REPAL');
  assert.equal(rowModel(tx({ counterparty: '  ' })).name, 'Unknown');
});

test('summary amounts use green for money received and true minus for net outflow and paid', () => {
  assert.deepEqual(summaryAmount(-21544, 'net', false), { text: '−₹215.44', tone: 'neutral' });
  assert.deepEqual(summaryAmount(1266000, 'net', false), { text: '₹12,660', tone: 'income' });
  assert.deepEqual(summaryAmount(0, 'net', false), { text: '₹0', tone: 'neutral' });
  assert.deepEqual(summaryAmount(1266000, 'received', false), { text: '+₹12,660', tone: 'income' });
  assert.deepEqual(summaryAmount(21544, 'paid', false), { text: '−₹215.44', tone: 'neutral' });
  for (const kind of ['received', 'paid'] as const) {
    assert.deepEqual(summaryAmount(0, kind, false), { text: '₹0', tone: 'neutral' });
  }
});

test('summary masking hides the amount and preserves its tone', () => {
  assert.deepEqual(summaryAmount(12000, 'net', true), { text: '••••••', tone: 'income' });
  assert.deepEqual(summaryAmount(-12000, 'net', true), { text: '••••••', tone: 'neutral' });
  assert.deepEqual(summaryAmount(12000, 'received', true), { text: '••••••', tone: 'income' });
  assert.deepEqual(summaryAmount(12000, 'paid', true), { text: '••••••', tone: 'neutral' });
});

test('summary captions describe the balance and pluralise the transaction count', () => {
  assert.equal(netCaption(-1), 'You paid more');
  assert.equal(netCaption(1), 'You received more');
  assert.equal(netCaption(0), 'All settled');
  assert.equal(transactionCount(0), '0 transactions');
  assert.equal(transactionCount(1), '1 transaction');
  assert.equal(transactionCount(2), '2 transactions');
});

test('display amounts use exact paise, true minus and neutral zero', () => {
  assert.deepEqual(amountDisplay(12345678), { text: '+₹1,23,456.78', tone: 'success' });
  assert.deepEqual(amountDisplay(-21544), { text: '−₹215.44', tone: 'neutral' });
  assert.deepEqual(amountDisplay(0), { text: '₹0', tone: 'neutral' });
  assert.deepEqual(amountDisplay(3500, 'plain'), { text: '₹35', tone: 'neutral' });
});

test('due labels and reminder tone use local calendar days across month boundaries', () => {
  const today = new Date(2026, 11, 31, 17, 30);
  assert.deepEqual(dueDisplay('2026-12-31', today), { label: 'Due today', tone: 'warning' });
  assert.equal(dueDisplay('2027-01-01', today).label, 'Due tomorrow');
  assert.equal(dueDisplay('2027-01-03', today).label, 'Due 3 Jan');
  assert.deepEqual(dueDisplay('2026-12-29', today), { label: 'Overdue 2 days', tone: 'danger' });
  assert.equal(dueDisplay('2026-12-30', today).label, 'Overdue 1 day');
  assert.equal(dueDisplay(null, today).label, 'No due date');
  assert.equal(reminderTone('2027-01-01', today), 'upcoming');
  assert.equal(reminderTone('2026-12-31', today), 'today');
  assert.equal(reminderTone('2026-12-30', today), 'overdue');
  assert.equal(reminderTone(null, today), 'upcoming');
});

test('a friend expense shows only the existing debt between that friend and the owner', () => {
  const rows = [
    { party: SELF, paidPaise: 15200, sharePaise: 2000 },
    { party: 'friend', paidPaise: 0, sharePaise: 11200 },
    { party: 'other', paidPaise: 0, sharePaise: 2000 },
  ];
  assert.equal(friendExpenseEffect(rows, 'friend'), 11200);
  assert.equal(friendExpenseEffect(rows, 'missing'), 0);
  assert.equal(friendExpenseEffect(rows.map((row) => ({ ...row, paidPaise: row.party === 'friend' ? 15200 : 0 })), 'friend'), -2000);
});

test('reminder wording retains the amount, reason and UPI line for every tone', () => {
  for (const timingSentence of ['It is coming up.', 'The payment is due today.', 'The payment is overdue.']) {
    const message = buildExpectedReminderMessage({ name: 'Asha Patel', amountPaise: 10500, reason: 'Mess', upiId: 'asha@upi', timingSentence });
    assert.ok(message.includes('105'));
    assert.ok(message.includes('Mess'));
    assert.ok(message.includes('asha@upi'));
    assert.ok(message.includes(timingSentence));
  }
});

test('non-spending classifier preserves linked investments and transfers', () => {
  assert.equal(isNonSpending({ txn_kind: 'payment', investment_linked: true }), true);
  assert.equal(isNonSpending({ txn_kind: 'transfer' }), true);
  assert.equal(isNonSpending({ txn_kind: 'payment' }), false);
});

test('manual date label uses local today and yesterday', () => {
  const now = new Date(2026, 11, 11, 23, 45);
  assert.equal(recordDateLabel('2026-12-11', now), 'Today, 11 Dec');
  assert.equal(recordDateLabel('2026-12-10', now), 'Yesterday, 10 Dec');
  assert.equal(recordDateLabel('2026-11-20', now), '20 Nov 2026');
});

test('bank logos resolve known aliases, a custom monogram and cash', () => {
  const logos = { bob: 10, sbi: 11 };
  assert.equal(resolveBankLogo(logos, null, 'Bank of Baroda').asset, 10);
  assert.equal(resolveBankLogo(logos, 'sbi').kind, 'logo');
  assert.equal(resolveBankLogo(logos, null, 'Custom Bank').kind, 'fallback');
  assert.equal(resolveBankLogo(logos, null, 'Custom Bank').bank.monogram, 'C');
  assert.equal(resolveBankLogo(logos, null, null, true).kind, 'cash');
});

test('split result describes amounts from the existing evaluation', () => {
  const shares = [
    { party: SELF, sharePaise: 1000 }, { party: 'Asha', sharePaise: 1000 },
    { party: 'Ravi', sharePaise: 1000 }, { party: 'Nina', sharePaise: 1000 },
  ];
  const money = (paise: number) => '₹' + paise / 100;
  assert.deepEqual(splitResultLines(SELF, shares.slice(0, 2), String, money), [{ label: 'Asha owes you ₹10', received: true }]);
  assert.deepEqual(splitResultLines('Asha', shares, String, money), [{ label: 'You owe Asha ₹10', received: false }]);
  assert.deepEqual(splitResultLines(SELF, shares, String, money), [{ label: '3 people owe you ₹30', received: true }]);
});

test('Home keeps refund-inclusive net and charts the existing income and spending split', () => {
  const model = summarize(100000, 75000, 0, 5000, 8000);
  assert.equal(model.netPaise, 30000);
  assert.deepEqual(flowProportions(model.monthIncomePaise, model.monthExpensePaise), { income: 4 / 7, spent: 3 / 7 });
  assert.deepEqual(flowProportions(0, 250), { income: 0, spent: 1 });
  assert.equal(flowProportions(0, 0), null);
  assert.deepEqual(amountDisplay(-model.monthExpensePaise), { text: '−₹750', tone: 'neutral' });
  assert.deepEqual(amountDisplay(model.netPaise), { text: '+₹300', tone: 'success' });
  assert.deepEqual(amountDisplay(0), { text: '₹0', tone: 'neutral' });
});

test('chart labels keep selection clear and donut selection toggles or switches', () => {
  assert.equal(showChartTick(9, 10, true), false);
  assert.equal(showChartTick(10, 10, false), true);
  assert.equal(showChartTick(8, 10, true), true);
  assert.equal(showChartTick(8, 10, true, 2.5), false);
  assert.equal(showChartTick(9, -1, true), true);
  assert.equal(toggleCategory(null, 'Food'), 'Food');
  assert.equal(toggleCategory('Food', 'Food'), null);
  assert.equal(toggleCategory('Food', 'Fuel'), 'Fuel');
});

test('budget summary preserves the existing threshold, avoids duplicate spending and guards zero', () => {
  const budget = (category: string, limit: number) => ({ category, amount_paise: limit } as Budget);
  const food = budget('Food', 10000);
  const fuel = budget('Fuel', 20000);
  assert.equal(NEAR_LIMIT_PERCENT, 80);
  assert.equal(progressFor(food, 7999).state, 'within');
  assert.equal(progressFor(food, 8000).state, 'near');
  assert.equal(progressFor(food, 10000).state, 'near');
  assert.equal(progressFor(food, 10001).state, 'exceeded');
  assert.equal(budgetBarPercent(100, 0), 0);
  assert.equal(summarizeBudgets([], 10000), null);
  assert.deepEqual(summarizeBudgets([progressFor(food, 11000), progressFor(fuel, 1000)], 15000),
    { overall: false, used: 12000, limit: 30000, count: 2, state: 'exceeded', stateCount: 1, outside: 3000 });
  assert.deepEqual(summarizeBudgets([progressFor(food, 8000), progressFor(budget('FOOD', 12000), 8000)], 8000),
    { overall: false, used: 8000, limit: 22000, count: 2, state: 'near', stateCount: 1, outside: 0 });
});


test('overview axis uses the approved examples and four intervals', () => {
  assert.deepEqual(overviewAxis(3300500), { max: 4000000, ticks: [0, 1000000, 2000000, 3000000, 4000000] });
  assert.equal(overviewAxis(58000).max, 60000);
  assert.ok(overviewAxis(0).max > 0);
});

test('compact money keeps sign and fractional paise', () => {
  assert.equal(compactAmount(-30300 * 100), '−₹30.3K');
  assert.equal(compactAmount(12345678), '+₹1.2345678L');
  assert.equal(compactAmount(0), '₹0');
});

test('overall budget takes precedence over category budgets', () => {
  const overall = progressFor({ category: null, amount_paise: 50000 } as Budget, 39500);
  const category = progressFor({ category: 'Food', amount_paise: 10000 } as Budget, 11000);
  assert.equal(overall.percentUsed, 79);
  assert.equal(overall.remainingPaise, 10500);
  assert.equal(overall.state, 'within');
  const summary = { overall: true, used: 39500, limit: 50000, count: 1, state: 'within', stateCount: 1, outside: 0 };
  assert.deepEqual(summarizeBudgets([overall], 39500), summary);
  assert.deepEqual(summarizeBudgets([category, overall], 39500), summary);
});

test('sheet submit buttons require a name, participants or an amount as appropriate', () => {
  assert.equal(validPersonName('  '), false);
  assert.equal(validPersonName('Mira'), true);
  assert.equal(validGroupDraft('Goa trip', 0), false);
  assert.equal(validGroupDraft('  ', 2), false);
  assert.equal(validGroupDraft('Goa trip', 2), true);
  assert.equal(validExpectedDraft('Mira', '1.23'), true);
  assert.equal(validExpectedDraft('Mira', 'Infinity'), false);
  assert.equal(validExpectedDraft('Mira', '0.001'), false);
  assert.equal(validExpectedDraft('', '1'), false);
});


test('profile capture chip reflects the same checks and leaves source statuses intact', () => {
  const sms: HealthRow = { id: 'sms_permission', status: 'ok', title: 'SMS permission', detail: 'Allowed.', page: 'app_info' };
  const battery: HealthRow = { id: 'battery', status: 'attention', title: 'Battery optimisation', detail: 'Optimised', page: 'battery' };
  assert.equal(captureOverall([sms]).chip, 'All good');
  assert.equal(captureOverall([sms, battery]).chip, '1 to check');
  assert.equal(captureOverall([{ ...sms, status: 'attention' }, battery]).chip, 'Action needed');
  assert.deepEqual([sms.status, battery.status], ['ok', 'attention']);
});

test('category groups are presentation only; all original entries stay visible', () => {
  const category = (id: string, name: string, type: CategoryView['type'], isCustom = false): CategoryView => ({ id, name, type, isCustom, icon: 'Tag', color: '#64748B' });
  const rows = [category('food', 'Food & Dining', 'expense'), category('family', 'family', 'expense', true),
    category('legacy', 'Investment', 'income'), category('other', 'Investments', 'income')];
  const expenses = groupCategories(rows, 'expense');
  assert.deepEqual(expenses.map((group) => group.title), ['Your categories · 1', 'Default', 'System']);
  assert.deepEqual(expenses.slice(0, 2).flatMap((group) => group.rows.map((row) => row.id)).sort(), ['family', 'food']);
  const income = groupCategories(rows, 'income');
  assert.deepEqual(income.map((group) => group.title), ['Default']);
  assert.deepEqual(income[0].rows.map((row) => row.id), ['legacy', 'other']);
  assert.equal(rows[1].name, 'family');
});

test('merchant display hides same-name renames and sorts and searches names and categories', () => {
  const alias = (id: string, original_text: string, display_name: string, category: string | null): MerchantAlias =>
    ({ id, user_id: 'sample', match_key: id, original_text, display_name, category, created_at: '', updated_at: '' });
  const rows = [alias('1', 'Zara', 'ZARA', 'Shopping'), alias('2', 'Anil Repal', 'Anil Sopan Repal', null), alias('3', 'SBI', 'sbi', 'Food & Dining')];
  const aliases = rows.map((row) => ({ ...row, match_key: row.original_text.toLowerCase() }));
  const payees = new Map([['uber', { name: 'UBER', count: 3 }], ['zara', { name: 'ZARA', count: 2 }]]);
  const names = (search: string) => merchantGroups(aliases, payees, search).map((group) => group.name);
  const shown = merchantGroups(aliases, payees, '');
  assert.deepEqual(shown.map((group) => group.links.map((link) => link.text)), [['Anil Repal'], [], []]);
  assert.deepEqual(names(''), ['Anil Sopan Repal', 'SBI', 'Zara']);
  assert.equal(shown[2].count, 2);
  assert.deepEqual(names('FOOD AND DINING'), ['SBI']);
  assert.deepEqual(names('ANIL'), ['Anil Sopan Repal']);
  assert.deepEqual(names('ube'), ['Uber'], 'a payee nothing is saved for is found by search only');
  assert.equal(rows[0].display_name, 'ZARA');
});

test('payment app logos resolve all payment picker choices and fall back when a file is absent', () => {
  const assets = { 'com.phonepe.app': 7, 'in.amazon.mShop.android.shopping': 8 };
  assert.deepEqual(resolvePaymentAppLogo('PhonePe', assets), { asset: 7, initials: 'Pe' });
  assert.deepEqual(resolvePaymentAppLogo('com.phonepe.app', {}), { asset: undefined, initials: 'Pe' });
  assert.deepEqual(resolvePaymentAppLogo('Amazon Pay', assets), { asset: 8, initials: 'A' });
  assert.deepEqual(resolvePaymentAppLogo('in.amazon.mShop.android.shopping', assets), { asset: 8, initials: 'A' });
  for (const app of ['Google Pay', 'Paytm', 'CRED', 'BHIM']) {
    assert.notEqual(resolvePaymentAppLogo(app, {}).initials, '?');
  }
  assert.deepEqual(resolvePaymentAppLogo('unknown app', assets), { asset: undefined, initials: 'U' });
});

test('Analytics presets end today with inclusive dates and invalid drafts cannot apply', () => {
  const today = new Date(2026, 11, 12, 10);
  assert.deepEqual(analyticsPresetRange('week', today), { from: '2026-12-06', to: '2026-12-12' });
  assert.deepEqual(analyticsPresetRange('month', today), { from: '2026-11-13', to: '2026-12-12' });
  assert.deepEqual(analyticsPresetRange('quarter', today), { from: '2026-09-13', to: '2026-12-12' });
  assert.deepEqual(analyticsPresetRange('year', today), { from: '2026-01-01', to: '2026-12-12' });
  assert.equal(validateRange(null, '2026-12-12').ok, false);
  assert.equal(validateRange('2026-12-12', '2026-12-11').ok, false);
  assert.equal(validateRange('2026-12-12', '2026-12-12').ok, true);
  assert.equal(compactRangeLabel('2026-12-01', '2026-12-11'), '1 Dec – 11 Dec 2026');
});

console.log(`\n${passed} format tests passed`);
