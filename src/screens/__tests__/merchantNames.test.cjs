/** The Merchant names screen (Profile) over a real local database: suggestions, rename, link, unlink, undo, light and dark. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

let slots, cursor, effects;
const changed = (a, b) => !a || !b || b.some((value, i) => !Object.is(value, a[i]));
const react = {
  useState(initial) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
  },
  useRef(initial) { const i = cursor++; return (slots[i] ??= { current: initial }); },
  useMemo(make, deps) { const i = cursor++; if (changed(slots[i]?.deps, deps)) slots[i] = { deps, value: make() }; return slots[i].value; },
  useCallback(fn, deps) { return react.useMemo(() => fn, deps); },
  useEffect(effect, deps) { const i = cursor++; if (changed(slots[i], deps)) { slots[i] = deps; effects.push(effect); } },
};
const visit = (node, predicate, found = []) => {
  if (Array.isArray(node)) { node.forEach((child) => visit(child, predicate, found)); return found; }
  if (!node || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  for (const value of [node.props?.children, node.props?.ListHeaderComponent, node.props?.footer]) visit(value, predicate, found);
  return found;
};

(async () => {
  const at = (file) => import(require('node:url').pathToFileURL(path.resolve(__dirname, '../..', file)).href);
  const [{ NodeSqliteAdapter }, { runMigrations }, { TransactionRepository }, aliases, identity, model, format] = await Promise.all(['db/__tests__/testAdapter.ts', 'db/migrations.ts',
    'db/repositories/transactionRepository.ts', 'services/merchantAliasService.ts', 'services/payeeIdentity.ts', 'ui/profileDisplayModel.ts', 'utils/format.ts'].map(at));
  for (const colors of [{ canvas: '#110f17', card: '#1a1724', text: '#fff', muted: '#999', border: '#333' }, { canvas: '#fff', card: '#f7f6fb', text: '#111', muted: '#666', border: '#eee' }]) {
    const db = new NodeSqliteAdapter(); await runMigrations(db);
    const repo = new TransactionRepository(db);
    for (const counterparty of ['AKSH KHATOR', 'AKSH AMOL KHATOR', 'RAMESH KUMAR', 'RAMESH KUMAR']) await repo.create({ user_id: 'u', amount: 10, direction: 'expense', counterparty, category: 'Food', source: 'manual' });
    await repo.create({ user_id: 'someone-else', amount: 10, direction: 'expense', counterparty: 'PRIVATE', category: 'Food', source: 'manual' });
    let alert = null; let notified = 0;
    const named = (...names) => Object.fromEntries(names.map((name) => [name, name]));
    const dependencies = {
      react, 'react/jsx-runtime': require('react/jsx-runtime'),
      'react-native': { ...named('FlatList', 'Pressable', 'Text', 'View'), StyleSheet: { hairlineWidth: 1, create: (s) => s }, Alert: { alert: (title, message, buttons) => { alert = { title, message, buttons }; } } },
      'lucide-react-native': named('ChevronDown', 'ChevronUp', 'EllipsisVertical', 'Link2', 'LockKeyhole', 'Plus', 'Store', 'Trash2'),
      '../../theme': { palette: { darkCanvas: '#110f17', report: '#6c4cf1', amber: '#b45309', expenseText: '#dc2626' }, tint: (c) => c },
      '../ui/categoryIcon': { categoryIcon: () => 'Icon' }, '../components/PayeeAvatar': named('PayeeAvatar'), '../ui/formFields': named('FormField'),
      '../ui/display': { ...named('IconTile', 'PillButton', 'SectionLabel', 'StatusChip'), cardSurface: () => ({}) }, '../ui/rows': named('Group'),
      '../ui/common': named('CategoryIcon', 'Chip', 'EmptyBlock', 'Labeled', 'SearchField', 'Segmented', 'Sheet'),
      '../services/categoryService': { listCategories: async () => [], CATEGORY_COLORS: [], CATEGORY_ICONS: [] },
      '../services/transactionService': { getServiceDb: () => db }, '../components/PayeeNameTools': { PayeeSuggestions: 'PayeeSuggestions', useKnownPayees: () => [] },
      '../services/merchantAliasService': aliases, '../services/payeeIdentity': identity, '../ui/profileDisplayModel': model, '../utils/format': format,
    };
    const { code } = babel.transformSync(fs.readFileSync(path.resolve(__dirname, '../ManageSheets.tsx'), 'utf8'), {
      filename: 'ManageSheets.tsx', babelrc: false, configFile: false, presets: [[require.resolve('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]],
      plugins: [[require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], require.resolve('@babel/plugin-transform-modules-commonjs')],
    });
    const module = { exports: {} };
    vm.runInNewContext(code, { module, exports: module.exports, require: (name) => { if (!dependencies[name]) throw new Error(`unstubbed ${name}`); return dependencies[name]; } });
    const { MerchantNamesManager } = module.exports;

    slots = []; effects = [];
    const draw = () => { cursor = 0; return MerchantNamesManager({ visible: true, userId: 'u', colors, onClose() {}, onChanged: () => { notified += 1; } }); };
    const settle = async () => { for (let i = 0; i < 4; i += 1) { draw(); effects.splice(0).forEach((effect) => effect()); await new Promise((r) => setTimeout(r, 10)); } return draw(); };
    const button = (tree, label) => visit(tree, (n) => n.type === 'PillButton' && (n.props.accessibilityLabel === label || n.props.label === label))[0];
    const list = (tree) => visit(tree, (n) => n.type === 'FlatList')[0].props;
    const names = (tree) => list(tree).data.map((g) => g.name);
    const editor = (tree) => { const p = list(tree); const i = p.data.findIndex((g) => visit(p.renderItem({ item: g, index: 0 }), (n) => n.type?.name === 'MerchantEditor').length); return visit(p.renderItem({ item: p.data[i], index: i }), (n) => n.type?.name === 'MerchantEditor')[0]; };
    const press = async (label) => { alert.buttons.find((b) => b.text === label).onPress(); return settle(); };

    let tree = await settle();
    assert.deepEqual([...names(tree)], []);
    assert.ok(button(tree, 'Same, link them'), 'the likely duplicate is offered');
    button(tree, 'Same, link them').props.onPress();
    assert.equal((await aliases.listAliases(db, 'u')).length, 0, 'nothing is linked before the person confirms');
    tree = await press('Use “Aksh Khator”');
    assert.deepEqual([...names(tree)], ['Aksh Khator']);
    assert.equal(list(tree).data[0].count, 2);
    assert.equal(button(tree, 'Same, link them'), undefined);
    button(tree, 'Undo').props.onPress(); tree = await settle();
    assert.deepEqual([...names(tree)], []);

    // Any payee can be found by search, renamed, and found again under the bank's name; other accounts never show.
    const search = (text) => { visit(draw(), (n) => n.type === 'SearchField')[0].props.onChangeText(text); return settle(); };
    assert.deepEqual([...names(await search('private'))], []);
    tree = await search('ramesh');
    visit(list(tree).renderItem({ item: list(tree).data[0], index: 0 }), (n) => n.type === 'Pressable')[0].props.onPress();
    tree = await settle();
    editor(tree).props.onRename('SPIT Mess'); tree = await settle();
    assert.deepEqual([...names(tree)], ['Spit Mess'].map(format.toTitleCase));
    assert.deepEqual([...list(tree).data[0].links.map((l) => l.text)], ['Ramesh Kumar']);

    // Renaming to a name another payee already has asks first.
    alert = null; editor(tree).props.onRename('Aksh Khator');
    assert.match(alert.title, /Link with/);
    assert.equal((await aliases.listAliases(db, 'u'))[0].display_name, 'SPIT Mess');
    editor(tree).props.onLink('AKSH KHATOR'); tree = await press('Link');
    assert.equal(list(tree).data[0].links.length, 2);
    editor(tree).props.onUnlink(list(tree).data[0].links.find((l) => l.text === 'Aksh Khator')); tree = await settle();
    assert.equal(list(tree).data[0].links.length, 1);
    button(tree, 'Undo').props.onPress(); tree = await settle();
    assert.equal(list(tree).data[0].links.length, 2);
    assert.ok(notified >= 6, 'the rest of the app refreshes after every change');
    db.close();
  }
  console.log('merchant names screen tests passed');
})().catch((error) => { console.error(error); process.exit(1); });
