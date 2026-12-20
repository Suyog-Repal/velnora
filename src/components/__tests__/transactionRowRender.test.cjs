const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');
let hookState = [];
let hookIndex = 0;
const react = {
  memo: (component) => component,
  useState: (initial) => {
    const index = hookIndex++;
    if (!(index in hookState)) hookState[index] = initial;
    return [hookState[index], (update) => { hookState[index] = typeof update === 'function' ? update(hookState[index]) : update; }];
  },
};
const palette = {
  report: '#6C4CF1', emerald: '#6C4CF1', emeraldSoft: '#EFEBFF', neutralBg: '#F1EFF8',
  income: '#07865F', incomeText: '#07865F', expenseText: '#B83A47', warning: '#FFF3DC', amber: '#A86B12',
};
const icon = (name) => function Icon(props) { return { type: name, props }; };
const icons = Object.fromEntries(['ArrowDownLeft', 'CloudOff', 'MapPin', 'MessageSquare', 'ReceiptIcon'].map((name) => [name, icon(name)]));
icons.CATEGORY_ICON_MAP = { Tag: icon('Tag') };
const dependencies = {
  react,
  'react/jsx-runtime': require('react/jsx-runtime'),
  'react-native': { Pressable: 'Pressable', Text: 'Text', View: 'View' },
  '../ui/PaymentAppLogo': { PaymentAppLogo: ({ size }) => ({ type: 'PaymentAppLogo', props: { size } }), hasPaymentAppLogo: (label) => ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'CRED', 'Amazon Pay'].includes(label) },
  'lucide-react-native': { CreditCard: icon('CreditCard') },
  '../ui/transactionPresentation': { reservedCategories: { investment: { chip: 'Investment', color: '#6252B8', icon: 'TrendingUp' }, card_bill: { chip: 'Card bill', color: '#596A82', icon: 'CreditCard' } } },
  '../../theme': { palette, tint: (value) => value },
  '../../typography': { type: { caption: { fontSize: 12, lineHeight: 18, fontWeight: '400' } } },
  '../../icons': icons,
  './transactionRowModel': { relativeDay: () => '', rowModel: () => ({}), timeOfDay: () => '' },
};

function loadTsx(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const { code } = babel.transformSync(source, {
    filename: file, babelrc: false, configFile: false,
    presets: [[require.resolve('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]],
    plugins: [[require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: (name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected import: ${name}`);
    return dependencies[name];
  } }, { filename: file });
  return module.exports;
}

dependencies['./RowMetaTag'] = loadTsx('RowMetaTag.tsx');
dependencies['./transactionRowMetaModel'] = loadTsx('transactionRowMetaModel.ts');
const { TransactionRow } = loadTsx('TransactionRow.tsx');
const { ROW_META_TAG, RowMetaTag } = dependencies['./RowMetaTag'];
const { rowMetaParts } = dependencies['./transactionRowMetaModel'];

function visit(node, predicate, found = []) {
  if (Array.isArray(node)) { node.forEach((child) => visit(child, predicate, found)); return found; }
  if (!node || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  visit(node.props?.children, predicate, found);
  return found;
}

const event = (width) => ({ nativeEvent: { layout: { width } } });
function renderMeta(props, available, timeWidth, tagWidths) {
  hookState = []; hookIndex = 0;
  const row = TransactionRow({ name: 'Keshav Kumar', category: 'Bills and utilities', amount: '+₹105', direction: 'income', when: '11:29 am',
    source: { label: 'GPay', kind: 'neutral' }, sync: 'synced', categoryColor: '#07865F', colors: props.colors, ...props });
  const meta = visit(row, (node) => typeof node.type === 'function' && node.type.name === 'TransactionRowMeta')[0];
  assert.ok(meta, 'shared transaction row renders its meta line');
  const draw = () => { hookIndex = 0; return meta.type(meta.props); };
  let tree = draw();
  visit(tree, (node) => node.props?.onLayout && node.props?.style?.marginTop === 2 && node.props?.style?.minWidth === 0)[0].props.onLayout(event(available));
  const time = visit(tree, (node) => node.type === 'Text' && typeof node.props?.children === 'string' && node.props.children.includes('11:29 am'))[0];
  assert.ok(time, 'time is rendered separately');
  time.props.onLayout(event(timeWidth));
  for (const [key, width] of Object.entries(tagWidths)) {
    const tag = visit(tree, (node) => node.key === key)[0];
    assert.ok(tag, `${key} tag is rendered`);
    tag.props.onLayout(event(width));
  }
  tree = draw();
  return tree;
}

for (const colors of [
  { text: '#16141F', muted: '#6E6A80', border: '#ECEAF4', canvas2: '#F1EFF8' },
  { text: '#F2F0F8', muted: '#9A96AD', border: '#2A2736', canvas2: '#17151F' },
]) {
  const tree = renderMeta({ colors }, 250, 66, { source: 72 });
  const category = visit(tree, (node) => node.type === 'Text' && node.props?.children === 'Bills and utilities')[0];
  const time = visit(tree, (node) => node.type === 'Text' && node.props?.children === ' · 11:29 am')[0];
  assert.equal(category.props.numberOfLines, 1);
  assert.equal(category.props.ellipsizeMode, 'tail');
  assert.equal(category.props.style.flexShrink, 1);
  assert.equal(time.props.style.flexShrink, 0);
  assert.equal(time.props.numberOfLines, undefined);
  assert.equal(tree.props.children[1], null, 'normal font keeps the tag on the first line');
  assert.equal(tree.props.children[0].props.children[1].props.style.columnGap, 6);

  const large = renderMeta({ colors }, 250, 110, { source: 140 });
  assert.ok(large.props.children[1], 'large font moves the tag to the second line');
  assert.equal(large.props.children[1].props.style.rowGap, 4);
  assert.equal(visit(large, (node) => node.type === 'Text' && node.props?.children === ' · 11:29 am').length, 1);

  const classified = renderMeta({ colors, classification: 'investment', source: { label: 'Google Pay', kind: 'neutral' } }, 260, 66, { classification: 83, source: 102 });
  const rowTags = visit(classified, (node) => node.type === RowMetaTag);
  assert.deepEqual(rowTags.map((tag) => tag.props.label), ['Investment', 'Google Pay']);
  assert.ok(rowTags.every((tag) => RowMetaTag(tag.props).props.style.minHeight === 20));
  assert.equal(rowTags[1].props.icon.props.size, 14, 'payment logo stays inside its 14px container');
}

for (const label of ['Investment', 'Card bill', 'Manual', 'SMS', 'GPay', 'PhonePe', 'Paytm', 'BHIM', 'CRED', 'Amazon Pay']) {
  const tag = RowMetaTag({ label, color: '#6E6A80', backgroundColor: '#F1EFF8' });
  assert.equal(tag.props.style.minHeight, 20, `${label} tag has the shared 20px default height`);
  assert.equal(tag.props.style.paddingHorizontal, 8);
  assert.equal(tag.props.style.borderRadius, 6);
  assert.equal(visit(tag, (node) => node.type === 'Text')[0].props.style.fontSize, 11);
}
assert.equal(ROW_META_TAG.logoSize, 14);
assert.equal(ROW_META_TAG.iconGap, 4);
assert.deepEqual({ ...rowMetaParts('Food', '9:29 pm', '19 Dec · 9:29 pm') }, { category: '19 Dec', time: '9:29 pm' }, 'person history keeps its time separate');
console.log('transaction row render tests passed');
