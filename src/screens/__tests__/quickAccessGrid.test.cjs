// Home Quick access: the real section and tiles are rendered, then placed the way a wrapping flex row places them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

// Stands in for every import the grid does not depend on (icons, theme colours, services).
const stub = new Proxy(function stub() {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 'x' : k === '__esModule' ? true : stub), apply: () => stub });
let stored = null; let effects = []; let slots = []; let cursor = 0;
const react = {
  memo: (c) => c, useMemo: (f) => f(), useCallback: (f) => f, useRef: (v) => ({ current: v }), useEffect: (f) => effects.push(f),
  useState: (v) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof v === 'function' ? v() : v; return [slots[i], (n) => { slots[i] = n; }]; },
};
const native = { Pressable: 'Pressable', View: 'View', Text: 'Text', Switch: 'Switch', Image: 'Image', Alert: {}, StyleSheet: { create: (x) => x, hairlineWidth: 1 } };
function load(file, deps) {
  const { code } = babel.transformSync(fs.readFileSync(path.resolve(__dirname, file), 'utf8'), {
    filename: file, babelrc: false, configFile: false,
    presets: [[require.resolve('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]],
    plugins: [[require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: (n) => deps[n] ?? stub, JSON });
  return module.exports;
}
const base = { react, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': native };
const quick = load('../../services/quickAccess.ts', {});
const display = load('../../ui/display.tsx', base);
const { QuickAccessSection } = load('../HomeDashboard.tsx', {
  ...base, '../ui/display': display, '../services/quickAccess': quick,
  '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: () => ({ then: (f) => { f(stored); return { catch() {} }; } }), setItem: async () => {} } },
});
const { ShortcutGrid, RoundShortcut } = display;
const flat = (x) => (Array.isArray(x) ? x.flatMap(flat) : x ? [x] : []);
const style = (x) => Object.assign({}, ...flat(x));
/** Runs function components until only native elements are left. */
const expand = (n) => (Array.isArray(n) ? Array.from(n).flatMap(expand) : !n?.props ? [] : typeof n.type === 'function' && n.type !== stub ? expand(n.type(n.props)) : [{ type: n.type, props: n.props, kids: expand(n.props.children) }]);
const find = (nodes, test) => nodes.flatMap((n) => [...(test(n) ? [n] : []), ...find(n.kids, test)]);

/** Column and row of every tile for a grid of this width. */
function place(grid, width) {
  const g = style(grid.props.style);
  assert.equal(g.flexDirection, 'row'); assert.equal(g.flexWrap, 'wrap');
  assert.equal(g.justifyContent, undefined, 'rows start from the left');
  let x = 0; let row = 0;
  return grid.kids.map((tile) => {
    const t = style(typeof tile.props.style === 'function' ? tile.props.style({ pressed: false }) : tile.props.style);
    assert.equal(t.flex ?? t.flexGrow, undefined, 'a tile never stretches over an unfinished row');
    const w = Math.fround((parseFloat(t.width) / 100) * width);
    if (x > 0 && x + w + (g.columnGap ?? g.gap ?? 0) > width) { x = 0; row += 1; }
    const at = { row, col: Math.round(x / w), w, name: tile.props.accessibilityLabel, icon: style(tile.kids[0].props.style), alignItems: t.alignItems, top: t.justifyContent };
    x += w; return at;
  });
}
const WIDTHS = [280, 320, 335, 352.72, 371.43, 390, 560, 760];
const tile = (label) => RoundShortcut({ label, icon: 'Icon', color: 'x', colors: {}, onPress() {} });
function check(grid, count) {
  for (const width of WIDTHS) {
    const at = place(grid, width);
    assert.equal(at.length, count);
    at.forEach((t, i) => {
      assert.deepEqual([t.row, t.col], [Math.floor(i / 4), i % 4], `${count} shortcuts at ${width}: number ${i + 1}`);
      assert.equal(t.w, at[0].w, 'equal columns');
      assert.deepEqual([t.icon.width, t.icon.height, t.alignItems, t.top], [54, 54, 'center', 'flex-start'], 'icons line up at the top of the cell');
      assert.ok(t.w >= t.icon.width, 'the icon fits');
    });
  }
}

for (let n = 1; n <= 8; n += 1) check(expand(ShortcutGrid({ children: Array.from({ length: n }, (_, i) => tile(`Shortcut ${i}`)) }))[0], n);

// The real section, with the two shortcuts Home always adds.
function section(saved) {
  stored = saved && JSON.stringify(saved); slots = []; const pressed = []; let out;
  for (let pass = 0; pass < 2; pass += 1) {
    cursor = 0; effects = [];
    out = expand(QuickAccessSection({ colors: {}, onAction: (id) => pressed.push(id), children: [tile('Scheduled payments'), tile('Gallery')] }));
    if (pass === 0) effects.forEach((f) => f());
  }
  const grids = find(out, (n) => style(n.props.style).flexWrap === 'wrap');
  assert.equal(grids.length, 1, 'one grid holds every shortcut');
  return { grid: grids[0], pressed, hint: find(out, (n) => n.type === 'Text' && /All shortcuts are hidden/.test(String(n.props.children))).length };
}
const ids = ['add', 'split', 'expected', 'report', 'investments'];
const custom = ['report', 'investments', 'add', 'expected', 'split'];
for (let visible = 0; visible <= 5; visible += 1) {
  const { grid, pressed, hint } = section(custom.map((id, i) => ({ id, visible: i < visible })));
  check(grid, visible + 2);
  assert.deepEqual(grid.kids.map((k) => k.props.accessibilityLabel), [...custom.slice(0, visible).map((id) => quick.QUICK_ACCESS_LABELS[id]), 'Scheduled payments', 'Gallery'], 'customised order, then the fixed ones');
  grid.kids.slice(0, visible).forEach((k) => k.props.onPress());
  assert.deepEqual(pressed, custom.slice(0, visible), 'each shortcut still opens its own screen');
  assert.equal(hint, visible ? 0 : 1);
}
assert.deepEqual(section(null).grid.kids.slice(0, 5).map((k) => k.props.accessibilityLabel), ids.map((id) => quick.QUICK_ACCESS_LABELS[id]), 'default order');

// Names: one word stays on one line, several words may take two.
const text = (label) => find(expand(tile(label)), (n) => n.type === 'Text')[0].props;
assert.deepEqual([text('Investments').numberOfLines, text('Investments').adjustsFontSizeToFit], [1, true]);
assert.deepEqual([text('Scheduled payments').numberOfLines, text('Scheduled payments').adjustsFontSizeToFit], [2, false]);
console.log('ok: Quick access grid, 1-8 shortcuts, order, navigation');
