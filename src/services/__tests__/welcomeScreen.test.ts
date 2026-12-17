import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as tokens from '../../../tokens.ts';
import * as layout from '../../screens/welcomeLayout.ts';
import * as currency from '../../ui/currency.ts';
import * as display from '../../ui/displayModel.ts';

type Node = { type: string; props: Record<string, any> };
const element = (type: string, props: Node['props']): Node => ({ type, props });
let dimensions = { width: 360, height: 640, fontScale: 1 };
const safeArea = { top: 24, bottom: 24, left: 0, right: 0 };
const mockModules: Record<string, unknown> = {
  react: { useEffect: () => {}, useId: () => 'test', useRef: (current: unknown) => ({ current }) },
  'react/jsx-runtime': { jsx: element, jsxs: element },
  'react-native': {
    Animated: { View: 'Animated.View', Value: class { interpolate() { return 0; } } },
    Image: 'Image', Platform: { OS: 'android' }, Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
    useWindowDimensions: () => dimensions,
  },
  'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => safeArea },
  'expo-modules-core': { requireOptionalNativeModule: () => null },
  'expo-status-bar': { StatusBar: 'StatusBar' },
  'lucide-react-native': { ArrowDownLeft: 'ArrowDownLeft' },
  'react-native-svg': { __esModule: true, default: 'Svg', Defs: 'Defs', Path: 'Path', RadialGradient: 'RadialGradient', Rect: 'Rect', Stop: 'Stop' },
  '../../theme': tokens,
  '../ui/currency': currency,
  '../ui/displayModel': display,
  '../ui/motion': { MOTION: {}, useReduceMotion: () => false },
  '../ui/PurpleGradient': { PurpleGradient: 'PurpleGradient' },
  './welcomeLayout': layout,
  '../../assets/velnora-mark.png': 'velnora-mark.png',
};

const source = readFileSync(new URL('../../screens/WelcomeScreen.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText;
const screen: { WelcomeScreen?: (props: Record<string, unknown>) => Node } = {};
currency.setActiveCurrency('USD');
new Function('require', 'exports', compiled)((id: string) => {
  assert.ok(id in mockModules, 'Unexpected Welcome dependency: ' + id);
  return mockModules[id];
}, screen);
currency.setActiveCurrency('INR');
assert.ok(screen.WelcomeScreen);

function nodes(child: unknown): Node[] {
  if (Array.isArray(child)) return child.flatMap(nodes);
  if (!child || typeof child !== 'object' || !('props' in child)) return [];
  const node = child as Node;
  return [node, ...nodes(node.props.children)];
}

const labels = ['Get started', 'I already have an account', 'Continue without an account'];
for (const scenario of [
  { dark: false, width: 360, height: 640, fontScale: 1, stack: 220 },
  { dark: true, width: 412, height: 850, fontScale: 1, stack: 262 },
  { dark: true, width: 360, height: 640, fontScale: 2, stack: 220 },
]) {
  dimensions = scenario;
  const called: string[] = [];
  const tree = nodes(screen.WelcomeScreen({
    dark: scenario.dark, onGetStarted: () => called.push('signup'),
    onSignIn: () => called.push('signin'), onGuest: () => called.push('guestName'),
  }));
  const colors = layout.welcomeColors(scenario.dark);
  assert.equal(tree[0].props.style[1].backgroundColor, colors.canvas);
  assert.equal(tree.find(node => node.type === 'StatusBar')?.props.style, scenario.dark ? 'light' : 'dark');
  const scroll = tree.find(node => node.type === 'ScrollView');
  assert.ok(scroll);
  assert.notEqual(scroll.props.scrollEnabled, false);
  const content = nodes(scroll.props.children);
  const buttons = content.filter(node => node.type === 'Pressable');
  assert.deepEqual(buttons.map(button => button.props.accessibilityLabel), labels);
  buttons.forEach(button => button.props.onPress());
  assert.deepEqual(called, ['signup', 'signin', 'guestName']);
  const preview = content.find(node => node.props.pointerEvents === 'none');
  assert.equal(preview?.props.style.height, scenario.stack);
  assert.equal(preview?.props.importantForAccessibility, 'no-hide-descendants');
  const gradient = nodes(preview).find(node => node.type === 'PurpleGradient');
  const previewLayout = layout.welcomeLayout(scenario.width, scenario.height - safeArea.top - safeArea.bottom);
  assert.equal(gradient?.props.width, previewLayout.balanceWidth);
  assert.equal(gradient?.props.height, previewLayout.balanceHeight);
  assert.ok(previewLayout.transactionsTop + previewLayout.transactionsHeight < scenario.stack);
  const text = content.filter(node => node.type === 'Text');
  assert.deepEqual(text.map(node => node.props.children), [
    'VELNORA', 'Recorded balance', '₹24,580', 'Swiggy', '−₹420', 'Salary', '+₹42,000',
    'Your money, clearly.', 'Track spending, set budgets and see who owes whom. Private by default.',
    ...labels, 'Without an account, data stays on this device.',
  ]);
  for (const node of text.slice(7)) {
    assert.equal(node.props.numberOfLines, undefined);
    assert.equal(node.props.maxFontSizeMultiplier, undefined);
    assert.notEqual(node.props.allowFontScaling, false);
  }
}

const app = readFileSync(new URL('../../../App.tsx', import.meta.url), 'utf8');
assert.match(app, /<WelcomeScreen dark=\{props\.welcomeDark\} onGetStarted=\{\(\) => props\.setScreen\('signup'\)\}\s+onSignIn=\{\(\) => props\.setScreen\('signin'\)\} onGuest=\{\(\) => props\.setScreen\('guestName'\)\}/);
assert.match(app, /useResolvedScheme\(hasStoredMode \? mode : 'system'\)/);

for (const dark of [false, true]) {
  const c = layout.welcomeColors(dark);
  const contrast = [
    tokens.contrastRatio(c.text, c.canvas), tokens.contrastRatio(c.muted, c.canvas),
    tokens.contrastRatio(c.onPrimary, c.primary), tokens.contrastRatio(c.text, c.card),
    tokens.contrastRatio(c.accentText, c.canvas), tokens.contrastRatio(c.successText, c.card),
  ];
  assert.ok(contrast.every(value => value >= 4.5), contrast.join(', '));
  console.log(`Welcome ${dark ? 'dark' : 'light'} contrast (headline, muted, primary, secondary, link, salary): ${contrast.map(value => value.toFixed(2)).join(', ')}`);
}
assert.ok(tokens.contrastRatio(tokens.palette.onNavy, tokens.palette.purpleGradientBright) < 4.5);

function mix(a: string, b: string, fraction: number): string {
  return '#' + [1, 3, 5].map(index => {
    const start = parseInt(a.slice(index, index + 2), 16);
    const end = parseInt(b.slice(index, index + 2), 16);
    return Math.round(start + (end - start) * fraction).toString(16).padStart(2, '0');
  }).join('');
}
// The decorative balance copy sits near the top left, well before the brightest corner.
const previewTextBackgrounds = [
  mix(...layout.welcomeLightGradient, 0.64),
  tokens.shade(tokens.palette.purpleFill, 0.25),
];
for (const background of previewTextBackgrounds) {
  const label = mix(background, tokens.palette.onNavy, 0.9);
  assert.ok(tokens.contrastRatio(label, background) >= 4.5);
  assert.ok(tokens.contrastRatio(tokens.palette.onNavy, background) >= 4.5);
}
console.log('Welcome render structure, navigation, preview sizing and contrast passed.');
