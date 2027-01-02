const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

let state, cursor, effects, effectDeps, details, suggestions, saves, changed, closed;
const react = {
  useState(initial) {
    const index = cursor++;
    if (!(index in state)) state[index] = initial;
    return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  },
  useEffect(effect, deps) {
    const index = cursor++;
    if (!effectDeps[index] || deps.some((value, i) => value !== effectDeps[index][i])) {
      effectDeps[index] = deps;
      effects.push(effect);
    }
  },
};
const icon = (name) => Object.assign(() => null, { iconName: name });
const iconMap = Object.fromEntries(['Tag', 'Utensils', 'Briefcase', 'Utilities', 'CreditCard', 'TrendingUp'].map((name) => [name, icon(name)]));
const dependencies = {
  react,
  'react/jsx-runtime': require('react/jsx-runtime'),
  'react-native': { ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View' },
  '../../icons': { CATEGORY_ICON_MAP: iconMap },
  '../../theme': { palette: { purpleFill: '#6c4cf1', report: '#6c4cf1', onNavy: '#fff' }, tint: (c) => c + '26', ensureContrast: (c) => c },
  '../utils/format': { categoryLabel: (s) => s, toTitleCase: (s) => s },
  '../ui/common': Object.fromEntries(['Button', 'Chip', 'Input', 'Labeled', 'Sheet'].map((name) => [name, name])),
  '../ui/AccountPicker': { AccountPicker: 'AccountPicker' },
  '../components/PayeeNameTools': { PayeeSuggestions: 'PayeeSuggestions', useKnownPayees: () => [] },
  '../services/ledgerRules': { sourceLabel: () => 'SMS' },
  '../services/categorySuggestions': { getCategorySuggestions: async () => suggestions },
  '../services/transactionService': {
    getReviewDetails: async () => details,
    getServiceDb: () => ({}),
    completeTransactionReview: async (...args) => saves.push(args),
  },
};
dependencies['../ui/common'].formatPaise = (value) => '\u20b9' + value / 100;
function load(file) {
  const { code } = babel.transformSync(fs.readFileSync(path.resolve(__dirname, file), 'utf8'), {
    filename: file, babelrc: false, configFile: false,
    presets: [[require.resolve('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]],
    plugins: [[require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: (name) => dependencies[name] ?? {} });
  return module.exports;
}
dependencies['../ui/categoryIcon'] = load('../../ui/categoryIcon.ts');
const { categoryIcon } = dependencies['../ui/categoryIcon'];
assert.equal(categoryIcon({ name: 'Utilities', icon: 'Tag' }), iconMap.Utilities);
assert.equal(categoryIcon({ name: 'Credit Card Payment', icon: 'Tag' }), iconMap.CreditCard);
assert.equal(categoryIcon({ name: 'Investment', icon: 'Tag' }), iconMap.TrendingUp);
assert.equal(categoryIcon({ name: 'Food', icon: 'utensils' }), iconMap.Utensils);
assert.equal(categoryIcon({ name: 'Custom', icon: 'unknown' }), iconMap.Tag);
const { CompleteTransactionSheet } = load('../LedgerSheets.tsx');
const categories = [
  { id: 'food', name: 'Food', type: 'expense', icon: 'Utensils', color: '#fb923c', isCustom: false },
  { id: 'salary', name: 'Salary', type: 'income', icon: 'Briefcase', color: '#4ade80', isCustom: false },
  { id: 'custom', name: 'Freelance', type: 'income', icon: 'Briefcase', color: '#123456', isCustom: true },
];
const schemes = [
  { canvas: '#110f17', card: '#1a1724', text: '#f4f3fa', muted: '#9a97ad', border: '#302c40' },
  { canvas: '#fff', card: '#f7f6fb', text: '#16141f', muted: '#6e6a80', border: '#eceaf4' },
];
let colors;
function draw() {
  cursor = 0;
  return CompleteTransactionSheet({ transactionId: 'tx', session: null, categories, colors,
    onClose: () => closed++, onChanged: () => changed++, onEdit: () => {} });
}
function visit(node, predicate, found = []) {
  if (Array.isArray(node)) { node.forEach((child) => visit(child, predicate, found)); return found; }
  if (!node || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  visit(node.props?.children, predicate, found);
  return found;
}
const label = (tree, name) => visit(tree, (n) => n.props?.accessibilityLabel === name)[0];
const text = (tree) => visit(tree, (n) => n.type === 'Text').map((n) => [n.props.children].flat().join('')).join('|');
const footerButton = (tree) => visit(tree.props.footer, (n) => n.type === 'Pressable')[0];
async function fresh(direction = 'expense', category = 'Other Expenses', missing = ['category'], suggested = []) {
  state = []; effects = []; effectDeps = []; saves = []; changed = closed = 0; suggestions = suggested;
  details = { transaction: { id: 'tx', amount_paise: 2000, direction, category, counterparty: 'Merchant', transaction_date: '2026-12-29T08:03:00Z', verification_status: 'needs_review', bank_name: 'SBI', account_last4: '4823' }, missing, duplicateOf: { counterparty: 'Merchant', transaction_date: '2026-12-29' } };
  draw(); effects.splice(0).forEach((effect) => effect());
  await new Promise(setImmediate);
  return draw();
}
(async () => {
  for (colors of schemes) {
    let tree = await fresh();
    assert.equal(tree.props.title, 'Pick a category');
    assert.equal(tree.props.closeButtonSize, 44);
    assert.ok(text(tree).includes('\u2191 Money out'));
    assert.ok(label(tree, 'Food'));
    assert.equal(label(tree, 'Salary'), undefined);
    assert.equal(footerButton(tree).props.disabled, true);
    assert.ok(text(tree.props.footer).includes('Choose a category'));
    label(tree, 'Food').props.onPress(); tree = draw();
    assert.equal(saves.length, 0, 'tile selection does not save');
    assert.equal(label(tree, 'Food').props.accessibilityState.checked, true);
    assert.equal(footerButton(tree).props.disabled, false);
    visit(tree, (n) => n.props?.accessibilityRole === 'radio' && text(n) === 'Income')[0].props.onPress(); tree = draw();
    assert.equal(label(tree, 'Food'), undefined);
    assert.ok(label(tree, 'Salary'));
    assert.ok(text(tree).includes('+\u20b920'));
    assert.ok(text(tree).includes('\u2193 Money in'));
    assert.equal(footerButton(tree).props.disabled, true, 'incompatible category cleared');
    label(tree, 'Freelance').props.onPress(); tree = draw();
    footerButton(tree).props.onPress();
    await new Promise(setImmediate);
    assert.equal(saves[0][1].direction, 'income');
    assert.equal(saves[0][1].category, 'Freelance');
    assert.equal(saves[0][1].category_id, 'custom');
    assert.equal(changed, 1); assert.equal(closed, 1);

    tree = await fresh('income', 'Salary', ['merchant', 'account']);
    assert.equal(label(tree, 'Salary').props.accessibilityState.checked, true);
    assert.ok(label(tree, 'Merchant'), 'merchant input retained');
    assert.ok(visit(tree, (n) => n.type === 'AccountPicker').length, 'account picker retained');
    footerButton(tree).props.onPress();
    await new Promise(setImmediate);
    assert.equal(saves.length, 0, 'missing merchant blocks save');
    label(tree, 'Merchant').props.onChangeText('Sender'); tree = draw();
    footerButton(tree).props.onPress();
    await new Promise(setImmediate);
    assert.equal(saves[0][1].counterparty, 'Sender');
    assert.equal(saves[0][1].bank_name, 'SBI');

    tree = await fresh('expense', 'Other Expenses', ['category'], ['Food']);
    assert.equal(label(tree, 'Food').props.accessibilityState.checked, true, 'existing suggestions preselect');
    tree = await fresh('expense', 'Other Expenses', ['duplicate', 'category']);
    visit(tree, (n) => n.type === 'Chip' && n.props.label === 'Same payment')[0].props.onPress(); tree = draw();
    assert.equal(footerButton(tree).props.disabled, false, 'duplicate merge remains possible without a category');
    footerButton(tree).props.onPress();
    await new Promise(setImmediate);
    assert.equal(saves[0][1].duplicate, 'merge');
  }
  console.log('Complete transaction sheet: selection, filtering, suggestions, save, review fields, duplicate merge, and both themes passed.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
