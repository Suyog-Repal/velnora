// Gestures and controls of the full-screen viewer, driven through its real touch handlers with a minimal React stand-in.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');

let now = 1000; let timers = []; let nextTimer = 1;
const setTimeoutFake = (fn, ms) => { timers.push({ id: nextTimer, at: now + ms, fn }); return nextTimer++; };
const clearTimeoutFake = (id) => { timers = timers.filter((t) => t.id !== id); };
const advance = (ms) => { now += ms; const due = timers.filter((t) => t.at <= now); timers = timers.filter((t) => t.at > now); due.forEach((t) => t.fn()); };

let inst; // the component being rendered
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
const slot = (make) => { const i = inst.cursor++; if (!(i in inst.slots)) inst.slots[i] = make(); return inst.slots[i]; };
const react = {
  memo: (c) => c,
  useRef: (v) => slot(() => ({ current: v })),
  useState: (v) => { const own = inst; const s = slot(() => ({ v })); return [s.v, (n) => { s.v = typeof n === 'function' ? n(s.v) : n; own.dirty = true; }]; },
  useMemo: (f, deps) => { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.v = f(); s.deps = deps; } return s.v; },
  useCallback: (f, deps) => react.useMemo(() => f, deps),
  useEffect: (f, deps) => { const s = slot(() => ({})); if (changed(s.deps, deps)) { s.deps = deps; inst.effects.push(() => { s.off?.(); s.off = f(); }); } },
};
class Value { constructor(v) { this.v = v; } setValue(v) { this.v = v; } }
const animation = (run) => ({ start: run });
const native = {
  ActivityIndicator: 'ActivityIndicator', Alert: {}, FlatList: 'FlatList', Image: { getSize() {} }, Modal: 'Modal', Pressable: 'Pressable', StatusBar: 'StatusBar', Text: 'Text', View: 'View',
  Animated: { Value, Image: 'AnimatedImage', spring: (v, c) => animation(() => v.setValue(c.toValue)), parallel: (l) => animation(() => l.forEach((a) => a.start())) },
  PanResponder: { create: (config) => ({ panHandlers: { config } }) },
  StyleSheet: { create: (x) => x }, useWindowDimensions: () => ({ width: 400, height: 800 }),
};
function load(file, deps) {
  const { code } = babel.transformSync(fs.readFileSync(path.resolve(__dirname, file), 'utf8'), {
    filename: file, babelrc: false, configFile: false,
    presets: [[require.resolve('@babel/preset-typescript'), { isTSX: true, allExtensions: true }]],
    plugins: [[require.resolve('@babel/plugin-transform-react-jsx'), { runtime: 'automatic' }], require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: (n) => deps[n], Date: { now: () => now }, setTimeout: setTimeoutFake, clearTimeout: clearTimeoutFake });
  return module.exports;
}
const opened = [];
const zoomMath = load('../../ui/zoomMath.ts', {});
const kinds = load('../../services/attachmentKinds.ts', {});
const { PdfPage } = load('../PdfPage.tsx', {
  react, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': native, 'react-native-pdf-renderer': { __esModule: true, default: 'PdfReader' },
  'lucide-react-native': { ExternalLink: 'ExternalLink', FileText: 'FileText', FileWarning: 'FileWarning', LockKeyhole: 'LockKeyhole' }, '../../theme': { palette: {} },
  '../services/attachmentFiles': { openPdfWith: async (...a) => { opened.push(a); } }, '../ui/zoomMath': zoomMath,
});
const { AttachmentViewer, ZoomableImageBase } = load('../AttachmentViewer.tsx', {
  react, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': native,
  '../../icons': { RotateCcw: 'RotateCcw', Trash: 'Trash', X: 'X' }, '../ui/zoomMath': zoomMath,
  '../services/attachmentKinds': kinds, './PdfPage': { PdfPage },
});
function mount(component, props) {
  const self = { slots: [], cursor: 0, effects: [], dirty: true };
  const render = (next) => {
    if (next) { props = { ...props, ...next }; self.dirty = true; }
    while (self.dirty) { self.dirty = false; self.cursor = 0; self.effects = []; inst = self; self.tree = component(props); self.effects.forEach((e) => e()); }
    return self.tree;
  };
  render();
  return { render, unmount: () => self.slots.forEach((s) => s.off?.()) };
}
const all = (node, test, out = []) => {
  if (Array.isArray(node)) node.forEach((n) => all(n, test, out));
  else if (node?.props) { if (test(node)) out.push(node); all(node.props.children, test, out); }
  return out;
};

// One photo: touches go to the same handlers React Native calls.
function photo() {
  const calls = { tap: 0, dismiss: 0, zoom: [] };
  const m = mount(ZoomableImageBase, {
    item: { key: 'a', uri: 'file:///a.jpg', type: 'photo', width: 400, height: 800 }, view: { width: 400, height: 800 }, active: true,
    onZoomChange: (z) => calls.zoom.push(z), onPinchStart() {}, onTap: () => { calls.tap += 1; }, onDismiss: () => { calls.dismiss += 1; },
  });
  const root = () => m.render().props;
  const pts = (list) => list.map(([pageX, pageY]) => ({ pageX, pageY }));
  const event = (list, at = list[0]) => ({ nativeEvent: { touches: pts(list), pageX: at[0], pageY: at[1] } });
  const offset = () => { const t = all(m.render(), (n) => n.type === 'AnimatedImage')[0].props.style.transform; return { x: t[0].translateX.v, y: t[1].translateY.v, scale: t[2].scale.v }; };
  const tap = (x = 200, y = 400) => { root().onTouchStart(event([[x, y]])); now += 40; root().onTouchEnd(event([], [x, y])); };
  /** One finger dragged by (dx, dy). Returns whether the photo keeps the gesture (otherwise the list may take it and swipe). */
  const drag = (dx, dy, { vy = 0, release = true, fresh = true } = {}) => {
    const c = root().config; const e = event([[200 + dx, 300 + dy]]); const g = { dx, dy, vy };
    if (fresh) root().onTouchStart(event([[200, 300]]));
    assert.equal(c.onStartShouldSetPanResponder(event([[200, 300]])), true, "else React Native's Modal takes the touch for good");
    const blocksList = c.onShouldBlockNativeResponder();
    c.onPanResponderGrant(event([[200, 300]])); c.onPanResponderMove(e, g);
    const claimed = blocksList || !c.onPanResponderTerminationRequest({ nativeEvent: {} });
    if (release) c.onPanResponderRelease(event([], [0, 0]), g);
    if (release) root().onTouchEnd(event([], [200 + dx, 300 + dy]));
    return claimed;
  };
  return { calls, m, root, event, offset, tap, drag };
}

{ // A single tap toggles once, after the double-tap window; a double tap only zooms.
  const p = photo();
  p.tap(); assert.equal(p.calls.tap, 0); advance(300); assert.equal(p.calls.tap, 1);
  p.tap(); advance(100); p.tap(); advance(1000);
  assert.equal(p.calls.tap, 1, 'double tap never toggles the controls'); assert.ok(p.offset().scale > 1); assert.deepEqual(p.calls.zoom, [true]);
  p.tap(); advance(300); assert.equal(p.calls.tap, 2, 'a tap works while zoomed too');
}
{ // Swipe down closes only past the threshold (or as a flick); a short one returns.
  const p = photo();
  assert.ok(p.drag(0, 90, { release: false })); assert.equal(p.offset().y, 90, 'the photo follows the finger');
  const c = p.root().config;
  assert.equal(c.onPanResponderTerminationRequest({ nativeEvent: {} }), false, 'the list cannot take over a swipe down');
  p.m.render({ onDismiss: () => { p.calls.dismiss += 1; } }); assert.equal(p.root().config, c, 'a re-render keeps the gesture');
  c.onPanResponderRelease(p.event([], [0, 0]), { dx: 0, dy: 90, vy: 0 });
  assert.equal(p.calls.dismiss, 0); assert.equal(p.offset().y, 0);
  p.drag(5, 200); assert.equal(p.calls.dismiss, 1);
  p.drag(0, 60, { vy: 1.5 }); assert.equal(p.calls.dismiss, 2);
  advance(1000); assert.equal(p.calls.tap, 0, 'a swipe is not a tap');
}
{ // Sideways and upward drags are left to the list.
  const p = photo();
  assert.ok(!p.drag(150, 20)); assert.ok(!p.drag(-150, 60)); assert.ok(!p.drag(0, -200)); assert.equal(p.calls.dismiss, 0);
}
{ // Zoomed: dragging pans, never closes.
  const p = photo(); p.tap(); advance(100); p.tap(); advance(1000);
  const before = p.offset().y;
  assert.ok(p.drag(0, 300, { vy: 3 })); assert.equal(p.calls.dismiss, 0); assert.ok(p.offset().y > before, 'panned'); assert.ok(p.offset().scale > 1);
}
{ // A second finger turns the swipe into a pinch, and the finger left after a pinch cannot close.
  const p = photo(); p.drag(0, 200, { release: false });
  const c = p.root().config; const two = p.event([[150, 400], [250, 400]]);
  p.root().onTouchStart(two); c.onPanResponderMove(two, { dx: 0, dy: 200, vy: 0 }); assert.equal(p.offset().y, 0);
  c.onPanResponderRelease(p.event([], [0, 0]), { dx: 0, dy: 300, vy: 2 }); assert.equal(p.calls.dismiss, 0);
  assert.ok(!p.drag(0, 250, { fresh: false, release: false }), 'same touch, one finger lifted');
}
{ // Pinch the way hands do it: one finger lands first, the photo already owns the touch, then the second joins.
  const p = photo(); const c = p.root().config; const one = p.event([[200, 300]]);
  p.root().onTouchStart(one); c.onPanResponderGrant(one);
  const two = (d) => p.event([[200, 400 - d], [200, 400 + d]]);
  assert.equal(c.onPanResponderTerminationRequest(two(50)), false, 'the Modal asks for the touch when the second finger lands');
  p.root().onTouchStart(two(50)); c.onPanResponderMove(two(50), { dx: 0, dy: 0, vy: 0 });
  assert.equal(c.onPanResponderTerminationRequest({ nativeEvent: {} }), false, 'the list cannot break into a pinch');
  c.onPanResponderMove(two(100), { dx: 0, dy: 0, vy: 0 }); c.onPanResponderRelease(p.event([], [0, 0]), { dx: 0, dy: 0, vy: 0 });
  assert.equal(p.offset().scale, 2); assert.deepEqual(p.calls.zoom, [true]); assert.equal(p.calls.dismiss, 0);
}
{ // A waiting tap is dropped when the photo goes away or is swiped off screen.
  const p = photo(); p.tap(); p.m.render({ active: false }); advance(1000); assert.equal(p.calls.tap, 0);
  const q = photo(); q.tap(); q.m.unmount(); advance(1000); assert.equal(q.calls.tap, 0);
}

{ // The viewer: controls toggle together, come back for another photo and on reopening; Back always closes.
  let closed = 0;
  const items = ['a', 'b'].map((key) => ({ key, uri: `file:///${key}.jpg`, type: 'photo', width: 10, height: 10 }));
  const v = mount(AttachmentViewer, { visible: true, items, initialIndex: 0, onClose: () => { closed += 1; }, onDelete() {}, footer: (key) => `details ${key}` });
  const list = () => all(v.render(), (n) => n.type === 'FlatList')[0].props;
  const page = (i) => list().renderItem({ item: items[i], index: i }).props;
  const shown = () => [all(v.render(), (n) => n.props.accessibilityLabel === 'Close viewer').length, all(v.render(), (n) => /^details/.test(n.props.children)).length];
  const back = () => v.render().props.onRequestClose();
  assert.deepEqual(shown(), [1, 1]);
  page(0).onTap(); assert.deepEqual(shown(), [0, 0], 'close button and details hide');
  back(); assert.equal(closed, 1, 'Back closes with the controls hidden');
  page(0).onTap(); assert.deepEqual(shown(), [1, 1]);
  page(0).onTap(); v.render({ items: items.map((i) => ({ ...i })) }); assert.deepEqual(shown(), [0, 0], 'a background refresh keeps them hidden');
  list().onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 400 } } }); assert.deepEqual(shown(), [1, 1], 'next photo shows them again');
  page(1).onTap(); v.render({ visible: false }); v.render({ visible: true }); assert.deepEqual(shown(), [1, 1], 'reopening shows them again');
  page(1).onZoomChange(true); assert.deepEqual(shown(), [1, 0], 'details stay hidden while zoomed'); assert.equal(list().scrollEnabled, false);
  page(1).onDismiss(); back(); assert.equal(closed, 3);
}
const pdfItem = { key: 'p', uri: 'file:///p.pdf', type: 'photo', mimeType: 'application/pdf', fileName: 'Bill.pdf', sizeBytes: 2048 };
{ // A PDF page: opened only while on screen, page numbers, taps, zoom, and the fallback for files it cannot show.
  const calls = { tap: 0, scrolled: 0, zoom: [] };
  const resets = new Map();
  const p = mount(PdfPage, { item: pdfItem, view: { width: 400, height: 800 }, active: false, resets,
    onZoomChange: (z) => calls.zoom.push(z), onPinchStart() {}, onTap: () => { calls.tap += 1; }, onScrolled: () => { calls.scrolled += 1; } });
  const reader = () => all(p.render(), (n) => n.type === 'PdfReader');
  const text = () => all(p.render(), (n) => n.type === 'Text').map((n) => [].concat(n.props.children).join(''));
  const openWith = () => all(p.render(), (n) => n.props.accessibilityLabel === 'Open with another app');
  assert.equal(reader().length, 0, 'a PDF off screen is not opened');
  p.render({ active: true }); assert.equal(reader()[0].props.source, 'file:///p.pdf'); assert.ok(text().includes('Opening PDF…'));
  reader()[0].props.onPageChange(-1, 3); reader()[0].props.onPageChange(0, 3);
  assert.ok(text().includes('Page 1 of 3')); assert.equal(calls.scrolled, 0, 'opening is not scrolling');
  reader()[0].props.onPageChange(1, 3); assert.ok(text().includes('Page 2 of 3')); assert.equal(calls.scrolled, 1);
  const touch = (touches, y = 300) => ({ nativeEvent: { touches, pageX: 200, pageY: y } });
  const tap = (endY) => { p.render().props.onTouchStart(touch([{}])); now += 40; p.render().props.onTouchEnd(touch([], endY)); };
  tap(); advance(400); assert.equal(calls.tap, 1);
  tap(); advance(100); tap(); advance(1000); assert.equal(calls.tap, 1, 'a double tap only zooms');
  tap(); advance(290); p.render().props.onTouchStart(touch([{}])); now += 60; p.render().props.onTouchEnd(touch([])); advance(1000); assert.equal(calls.tap, 1, 'a slow double tap too');
  tap(500); advance(1000); assert.equal(calls.tap, 1, 'scrolling is not a tap');
  reader()[0].props.onScaleChange(2); reader()[0].props.onScaleChange(1); assert.deepEqual(calls.zoom, [true, false]);
  resets.get('p')(); assert.deepEqual([reader()[0].key, reader()[0].props.initialPageIndex], ['1', 1], 'fit to screen reopens the same page'); assert.equal(calls.zoom.at(-1), false);
  reader()[0].props.onPageChange(1, 3); assert.equal(calls.scrolled, 1);
  assert.equal(openWith().length, 0, 'another app is offered only when this one fails');
  for (const [reason, title] of [['password', /password protected/], ['invalid', /could not be opened/]]) {
    p.render({ active: false }); p.render({ active: true }); reader()[0].props.onError({ reason });
    assert.ok(text().some((t) => title.test(t))); assert.equal(reader().length, 0);
    openWith()[0].props.onPress(); assert.deepEqual([...opened.pop()], ['file:///p.pdf', 'Bill.pdf']);
  }
  p.render({ active: false, item: { ...pdfItem, uri: null, unavailable: true } }); p.render({ active: true }); assert.ok(text().some((t) => /not on this device/.test(t)));
  p.unmount(); assert.equal(resets.size, 0);
}
{ // Photos and PDFs in one viewer: name and size in the bar, sideways list locked while zoomed, free again on the next item.
  const items = [{ key: 'a', uri: 'file:///a.jpg', type: 'photo', width: 10, height: 10 }, pdfItem];
  const v = mount(AttachmentViewer, { visible: true, items, initialIndex: 0, onClose() {}, footer: () => 'details' });
  const list = () => all(v.render(), (n) => n.type === 'FlatList')[0].props;
  const at = (i) => list().renderItem({ item: items[i], index: i });
  assert.equal(at(0).type, ZoomableImageBase); assert.equal(at(1).type, PdfPage); assert.equal(at(1).props.active, false);
  list().onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 400 } } });
  assert.equal(at(1).props.active, true); assert.ok(all(v.render(), (n) => n.props.children === 'Bill.pdf · 2 KB').length);
  at(1).props.onZoomChange(true); assert.equal(list().scrollEnabled, false);
  v.render({ items: [items[0]] }); assert.equal(list().scrollEnabled, true, 'removing a zoomed PDF frees the list');
  v.render({ items }); at(1).props.onScrolled(); assert.equal(all(v.render(), (n) => n.props.accessibilityLabel === 'Close viewer').length, 0, 'reading on hides the controls');
}
console.log('ok: viewer taps, swipe down, pan, pinch, controls and Back');
