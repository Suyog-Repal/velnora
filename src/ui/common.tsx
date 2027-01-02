import { useEffect, useMemo, useRef, useState, type ComponentRef, type ComponentType, type ReactNode } from 'react';
import { Animated, Easing, Keyboard, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { ensureContrast, palette, radius, space, themeColors as buildThemeColors, tint } from '../../theme';
/** Builds the Colors roles for a scheme from the central tokens (single source for App and tests). */
export const themeColors = (dark: boolean): Required<Colors> => buildThemeColors(dark);
import { type } from '../../typography';
import { MOTION, useReduceMotion } from './motion';
import { ArrowDownLeft, ArrowUpRight, CATEGORY_ICON_MAP, Search, X } from '../../icons';
import type { Direction } from '../db/types';
import { formatMinor } from './currency';

/**
 * Per-scheme colour roles passed to every screen. The first five are the original roles; the rest are the richer surfaces of
 * the redesigned theme (optional so older call sites and tests that build a Colors object keep working).
 */
export type Colors = {
  canvas: string; card: string; border: string; text: string; muted: string;
  canvas2?: string; elevated?: string; input?: string; nav?: string; faint?: string;
};

export { currencySymbol } from './currency';
export const formatPaise = (paise: number): string => formatMinor(paise);

export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => NetInfo.addEventListener((s) => setOnline(s.isConnected !== false && s.isInternetReachable !== false)), []);
  return online;
}

export function Initial({ label, color, size = 40 }: { label: string; color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: `${color}26`, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color, fontWeight: '700', fontSize: size * 0.4 }}>{(label.trim().charAt(0) || '?').toUpperCase()}</Text></View>;
}

export function CategoryIcon({ icon, color, label, size = 40 }: { icon?: string | null; color: string; label: string; size?: number }) {
  // accepts local names (ShoppingCart) and server kebab-case names (shopping-cart)
  const pascal = icon ? icon.split(/[-_\s]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') : '';
  const Icon = CATEGORY_ICON_MAP[label.trim().toLowerCase() === 'utilities' ? 'Utilities' : pascal] ?? CATEGORY_ICON_MAP.Tag;
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: `${color}26`, alignItems: 'center', justifyContent: 'center' }}><Icon size={size * 0.5} color={color} /></View>;
}

/** Relative luminance of a #RRGGBB colour (WCAG). */
function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
const DARK_INK = '#101211'; // charcoal ink (dark theme background) for text on bright fills
/** White or dark ink, whichever has the higher contrast on `bg` (works for every accent and category colour). */
export function readableOn(bg: string): string {
  const l = luminance(bg);
  return (1.05 / (l + 0.05)) >= ((l + 0.05) / (luminance(DARK_INK) + 0.05)) ? '#FFFFFF' : DARK_INK;
}

export function Chip({ label, active, onPress, colors, color }: { label: string; active: boolean; onPress: () => void; colors: Colors; color?: string }) {
  const tint = color ?? palette.emerald;
  const purple = color === palette.purpleFill;
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [ui.chip, purple && { minHeight: 44, borderWidth: StyleSheet.hairlineWidth }, { borderColor: active ? tint : colors.border, backgroundColor: active ? tint : colors.card, opacity: pressed ? 0.75 : 1 }]}>
    <Text style={{ color: active ? (purple ? palette.onNavy : readableOn(tint)) : colors.text, ...type.chip, ...(active ? { fontWeight: '700' as const } : null) }}>{label}</Text>
  </Pressable>;
}

/** Category filter pill with the category's own icon and colour (Transactions, Gallery). Without an icon it is the "All" pill. */
export function FilterChip({ label, accessibilityLabel, icon: Icon, color, selected, onPress, onLayout, colors }: {
  label: string; accessibilityLabel: string; icon?: ComponentType<{ size: number; strokeWidth: number; color: string }> | null; color?: string;
  selected: boolean; onPress: () => void; onLayout?: (e: LayoutChangeEvent) => void; colors: Colors;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected }} hitSlop={{ top: 4, bottom: 4 }} onLayout={onLayout} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 36, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: Icon ? 11 : 16, paddingRight: Icon ? 14 : 16,
      borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: selected ? palette.purpleFill : colors.border,
      backgroundColor: selected ? palette.purpleFill : colors.card, opacity: pressed ? 0.78 : 1 })}>
    {Icon ? <Icon size={17} strokeWidth={2} color={selected ? palette.onNavy : ensureContrast(color ?? palette.report, colors.card)} /> : null}
    <Text numberOfLines={1} style={{ color: selected ? palette.onNavy : colors.text, fontSize: 13, fontWeight: selected ? '500' : '400', flexShrink: 1 }}>{label}</Text>
  </Pressable>;
}

/**
 * Income / Expense selector. The selected side is a solid fill with contrast-checked text and icon;
 * the other side is an outline with muted content, so the choice is clear in light and dark themes.
 * It only reports the choice: the caller's `value` is the single source of truth for the saved type.
 */
export function TypeToggle({ value, onChange, colors, expenseLabel = 'Expense', incomeLabel = 'Income', purple = false }: { value: Direction; onChange: (d: Direction) => void; colors: Colors; expenseLabel?: string; incomeLabel?: string; purple?: boolean }) {
  const option = (d: Direction, label: string, Icon: typeof ArrowUpRight) => {
    const active = value === d;
    const fill = purple ? palette.purpleFill : d === 'expense' ? palette.dangerDeep : palette.emerald;
    const fg = active ? (purple ? palette.onNavy : readableOn(fill)) : colors.muted;
    return <Pressable key={d} onPress={() => onChange(d)} accessibilityRole="radio" accessibilityState={{ selected: active, checked: active }} accessibilityLabel={label}
      style={({ pressed }) => [ui.typeOption, { backgroundColor: active ? fill : colors.card, borderColor: active ? fill : colors.border, opacity: pressed ? 0.85 : 1 }]}>
      <View style={[ui.typeIcon, { backgroundColor: active ? (fg === '#FFFFFF' ? 'rgba(255,255,255,0.18)' : 'rgba(16,18,17,0.12)') : 'transparent' }]}><Icon color={active ? fg : (purple ? palette.report : d === 'expense' ? palette.danger : palette.emerald)} size={16} strokeWidth={2} /></View>
      <Text style={{ color: active ? fg : colors.text, ...type.link }}>{label}</Text>
    </Pressable>;
  };
  return <View accessibilityRole="radiogroup" style={ui.typeRow}>{option('expense', expenseLabel, ArrowUpRight)}{option('income', incomeLabel, ArrowDownLeft)}</View>;
}

export function Button({ title, onPress, kind = 'primary', disabled, busy, icon: Icon, purple = false }: { title: string; onPress: () => void; kind?: 'primary' | 'danger' | 'ghost'; disabled?: boolean; busy?: boolean; purple?: boolean; icon?: ComponentType<{ size: number; color: string }> }) {
  const { fontScale } = useWindowDimensions(); // the icon grows with the label at larger text sizes
  const bg = kind === 'primary' ? (purple ? palette.purpleFill : palette.emerald) : kind === 'danger' && !purple ? tint(palette.danger, 0.14) : kind === 'ghost' && purple ? tint(palette.report, 0.14) : 'transparent';
  const border = kind === 'ghost' && !purple ? { borderWidth: 1.5, borderColor: palette.emerald } : null;
  const fg = kind === 'primary' ? (purple ? palette.onNavy : readableOn(palette.emerald)) : kind === 'danger' ? palette.expenseText : purple ? palette.report : palette.accentText;
  const off = disabled || busy;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
    style={({ pressed }) => [ui.button, border, Icon ? { flexDirection: 'row' as const, gap: space.sm } : null, { backgroundColor: bg, opacity: off ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed && !off ? 0.985 : 1 }] }]}>
    {Icon ? <Icon size={type.button.fontSize * fontScale} color={fg} /> : null}
    <Text style={{ ...type.button, color: fg, ...(Icon ? { flexShrink: 1 } : null) }}>{busy ? 'Please wait…' : title}</Text>
  </Pressable>;
}


/** Standard surface: every card in the app (balance excluded, it is navy) uses this padding, radius and border. */
export function Card({ colors, children, style, onPress, accessibilityLabel }: { colors: Colors; children: ReactNode; style?: ViewStyle; onPress?: () => void; accessibilityLabel?: string }) {
  const base: ViewStyle = { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: space.lg + 2 };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} android_ripple={{ color: tint(palette.accentText, 0.1) }}
    style={({ pressed }) => [base, style, pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] }]}>{children}</Pressable>;
}

/** Small uppercase caption above a group of rows. */
export function SectionLabel({ children, colors, style }: { children: string; colors: Colors; style?: TextStyle }) {
  return <Text style={[type.label, { color: colors.muted, marginTop: space.sm, marginBottom: space.sm }, style]}>{children.toUpperCase()}</Text>;
}

/** Search input with a visible focus state. */
export function SearchField({ colors, value, onChangeText, placeholder, accessibilityLabel, pill = false, purple = false }: { colors: Colors; value: string; onChangeText: (t: string) => void; placeholder: string; accessibilityLabel?: string; pill?: boolean; purple?: boolean }) {
  const [focused, setFocused] = useState(false);
  return <View style={[ui.search, pill && { borderRadius: radius.pill }, { backgroundColor: colors.input ?? colors.card, borderColor: focused ? (purple ? palette.report : palette.emerald) : colors.border, borderWidth: focused ? 1.5 : 1 }]}>
    <Search size={18} color={focused ? (purple ? palette.report : palette.emerald) : colors.muted} strokeWidth={2} />
    <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.muted} accessibilityLabel={accessibilityLabel ?? placeholder}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} returnKeyType="search" style={[ui.searchInput, { color: colors.text }]} />
    {value ? <Pressable onPress={() => onChangeText('')} hitSlop={14} accessibilityRole="button" accessibilityLabel="Clear search"><X size={16} color={colors.muted} strokeWidth={2} /></Pressable> : null}
  </View>;
}

/** Round 40dp icon button (close, clear, profile). */
export function IconButton({ children, onPress, colors, label, size = 40 }: { children: ReactNode; onPress: () => void; colors: Colors; label: string; size?: number }) {
  return <Pressable onPress={onPress} hitSlop={Math.max(0, (48 - size) / 2)} accessibilityRole="button" accessibilityLabel={label}
    style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderColor: colors.border, backgroundColor: pressed ? tint(palette.emerald, 0.12) : colors.card, alignItems: 'center', justifyContent: 'center' })}>{children}</Pressable>;
}

export function Labeled({ label, colors, children, hint, sentence = false }: { label: string; colors: Colors; children: ReactNode; hint?: string; sentence?: boolean }) {
  return <View style={{ marginBottom: 14 }}><Text style={[ui.label, { color: colors.muted }, sentence && { fontSize: 13, fontWeight: '500', letterSpacing: 0 }]}>{label}</Text>{children}{hint ? <Text style={[ui.hint, { color: colors.muted }]}>{hint}</Text> : null}</View>;
}

export function Input({ colors, purple = false, ...props }: TextInputProps & { colors: Colors; purple?: boolean }) {
  const [focused, setFocused] = useState(false);
  return <TextInput placeholderTextColor={colors.muted} {...props}
    onFocus={(e) => { setFocused(true); props.onFocus?.(e); }} onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
    style={[ui.input, { borderColor: focused ? (purple ? palette.report : palette.emerald) : colors.border, borderWidth: focused ? 1.5 : 1, backgroundColor: colors.input ?? colors.card, color: colors.text }, props.style]} />;
}

/** True while the software keyboard is on screen. */
export function useKeyboardVisible(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(showEvt, () => setShown(true));
    const b = Keyboard.addListener(hideEvt, () => setShown(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  return shown;
}

/**
 * Bottom sheet used for every form in the app.
 *
 * Keyboard handling: the modal is drawn edge-to-edge; KeyboardAvoidingView pads exactly the
 * keyboard height. The sheet is capped at 92 % of the remaining height, its body scrolls, and
 * the optional `footer` sits outside the scroll area so it always stays above the keyboard.
 *
 * Swipe-to-dismiss: a PanResponder on the grabber pill + header area tracks downward drags.
 * The sheet follows the finger and dismisses when dy > 100 px or velocity > 0.5. If the
 * gesture falls short it springs back. The ScrollView is never involved, so scroll and
 * swipe never conflict. All enter/exit animations (including backdrop) are driven by `rise`
 * and `dragY` so the Modal uses animationType="none".
 */
export function Sheet({ visible, onClose, title, colors, children, footer, headerAction, footerGap = space.md, handlesOnly = false, compactHeader = false, virtualized = false, closeButtonSize = 36 }: { visible: boolean; onClose: () => void; title: string; colors: Colors; children: ReactNode; footer?: ReactNode; /** Optional button shown left of the close button (e.g. edit). */ headerAction?: ReactNode; /** Space left under the last item when there is a footer: give a long form more, so its end clears the footer. */ footerGap?: number; /** The title is supplied in the scrolling content. */ handlesOnly?: boolean; compactHeader?: boolean; virtualized?: boolean; closeButtonSize?: number }) {
  const keyboard = useKeyboardVisible();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const contentRef = useRef<ComponentRef<typeof View>>(null);
  const rise = useRef(new Animated.Value(0)).current;
  const dragY = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReduceMotion();
  // Stable refs so the PanResponder (created once) always reads the latest callbacks/flags.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const reduceMotionRef = useRef(reduceMotion);
  useEffect(() => { reduceMotionRef.current = reduceMotion; }, [reduceMotion]);

  useEffect(() => {
    dragY.setValue(0);
    if (!visible) return;
    rise.stopAnimation();
    if (reduceMotion) { rise.setValue(1); return; }
    rise.setValue(0);
    // Springs in with no overshoot (a sheet that rose past its place would show a gap under it).
    Animated.spring(rise, { toValue: 1, stiffness: 300, damping: 30, mass: 1, overshootClamping: true, useNativeDriver: true }).start();
  }, [visible, rise, dragY, reduceMotion]);

  // After the keyboard opens (and the sheet shrinks), bring the focused field back into view.
  useEffect(() => {
    if (!keyboard) return;
    const t = setTimeout(() => {
      const focused = TextInput.State.currentlyFocusedInput?.() as unknown as { measureLayout?: (rel: unknown, ok: (x: number, y: number) => void, fail?: () => void) => void } | null;
      if (!focused?.measureLayout || !contentRef.current) return;
      try { focused.measureLayout(contentRef.current, (_x, y) => scrollRef.current?.scrollTo({ y: Math.max(0, y - 72), animated: true }), () => undefined); } catch { /* best effort */ }
    }, 80);
    return () => clearTimeout(t);
  }, [keyboard]);

  // Animated fade-out used by X button, backdrop tap, and Android back.
  // Lives in a ref so it is stable and safely closes over the Animated.Value refs.
  const animatedClose = useRef(() => {
    if (reduceMotionRef.current) { dragY.setValue(0); onCloseRef.current(); return; }
    rise.stopAnimation(); dragY.stopAnimation(); dragY.setValue(0);
    Animated.spring(rise, { toValue: 0, stiffness: 520, damping: 44, mass: 1, overshootClamping: true, useNativeDriver: true })
      .start(() => { onCloseRef.current(); });
  }).current;

  // Swipe-down PanResponder — attached only to grabber + header, never to the ScrollView.
  // onMoveShouldSetPanResponder (not onStart) means taps on header buttons work normally.
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) => gs.dy > 5 && gs.dy > Math.abs(gs.dx),
      onPanResponderGrant: () => { Keyboard.dismiss(); dragY.setValue(0); },
      onPanResponderMove: (_, gs) => { if (gs.dy > 0) dragY.setValue(gs.dy); },
      onPanResponderRelease: (_, gs) => {
        if (gs.dy > 100 || (gs.vy > 0.5 && gs.dy > 10)) {
          if (reduceMotionRef.current) { dragY.setValue(0); onCloseRef.current(); return; }
          Animated.parallel([
            Animated.timing(dragY, { toValue: 600, duration: 220, useNativeDriver: true, easing: Easing.in(Easing.cubic) }),
            Animated.timing(rise, { toValue: 0, duration: 200, useNativeDriver: true }),
          ]).start(() => { dragY.setValue(0); onCloseRef.current(); });
        } else {
          Animated.spring(dragY, { toValue: 0, useNativeDriver: true, tension: 65, friction: 9 }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragY, { toValue: 0, useNativeDriver: true, tension: 65, friction: 9 }).start();
      },
    })
  ).current;

  // Combined translateY: entrance slide (48 → 0 as rise goes 0 → 1) + live drag offset.
  // rise and dragY are stable Animated.Value refs — deps never change so this runs once.
  const sheetTranslateY = useMemo(
    () => Animated.add(rise.interpolate({ inputRange: [0, 1], outputRange: [64, 0] }), dragY),
    [rise, dragY],
  );

  // A Modal is its own Android window, so it needs its own SafeAreaProvider; without it the
  // bottom inset reads 0 and footer buttons slide under the system navigation bar.
  // animationType="none": all enter/exit animations are driven by 'rise' and 'dragY'.
  return <Modal visible={visible} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={animatedClose}>
    <SafeAreaProvider style={{ flex: 1 }}>
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
      {/* Backdrop — opacity is tied to 'rise' so it fades in on open and out on any close path */}
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: palette.sheetScrim, opacity: rise }]} pointerEvents="none" />
      {/* Tapping outside the sheet triggers animated close */}
      <Pressable style={StyleSheet.absoluteFill} onPress={animatedClose} accessibilityLabel="Close" />
      <Animated.View style={[ui.sheet, { backgroundColor: colors.canvas, borderColor: colors.border, opacity: rise, transform: [{ translateY: sheetTranslateY }] }]}>
        {/* Swipe-down target: grabber pill + header row only — never conflicts with scroll */}
        <View {...panResponder.panHandlers}>
          <View style={[ui.grabber, { backgroundColor: colors.border }]} />
          {handlesOnly || compactHeader ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, paddingHorizontal: compactHeader ? 20 : 14 }}>
            {compactHeader && <Text accessibilityRole="header" style={{ flex: 1, color: colors.text, fontSize: 20, fontWeight: '500' }}>{title}</Text>}
            {headerAction}
            <Pressable onPress={animatedClose} accessibilityRole="button" accessibilityLabel="Close" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={[ui.closeButton, { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.card, borderColor: colors.border }]}><X color={colors.muted} size={18} /></View>
            </Pressable>
          </View> : <View style={ui.sheetHeader}><Text style={[ui.sheetTitle, { color: colors.text, flex: 1 }]} numberOfLines={1}>{title}</Text>{headerAction ? <View style={{ marginRight: 10 }}>{headerAction}</View> : null}<Pressable onPress={animatedClose} hitSlop={14} accessibilityRole="button" accessibilityLabel="Close" style={[ui.closeButton, { width: closeButtonSize, height: closeButtonSize, borderRadius: closeButtonSize / 2, backgroundColor: colors.card, borderColor: colors.border }]}><X color={colors.muted} size={18} /></Pressable></View>}
        </View>
        {virtualized ? children : <ScrollView ref={scrollRef} style={ui.sheetScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: handlesOnly ? 0 : 14, paddingBottom: footer ? footerGap : 28 }}>
          <View ref={contentRef} collapsable={false}>{children}</View>
        </ScrollView>}
        {footer ? <View style={[ui.sheetFooter, { borderTopColor: colors.border, backgroundColor: colors.canvas }]}>{footer}</View> : null}
        {/* Navigation-bar inset only while the keyboard is closed (the keyboard already covers that strip). */}
        <SafeAreaView edges={keyboard ? [] : ['bottom']} />
      </Animated.View>
    </KeyboardAvoidingView>
    </SafeAreaProvider>
  </Modal>;
}

export function EmptyBlock({ title, text, colors }: { title: string; text: string; colors: Colors }) {
  return <View style={[ui.empty, { backgroundColor: colors.card, borderColor: colors.border }]}><Text style={{ color: colors.text, ...type.cardTitle }}>{title}</Text><Text style={{ color: colors.muted, textAlign: 'center', marginTop: 6 }}>{text}</Text></View>;
}

export const ui = StyleSheet.create({
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', marginRight: 8 },
  search: { minHeight: 48, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10, marginBottom: 12 },
  searchInput: { flex: 1, minHeight: 46, ...type.body },
  button: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, marginTop: 8 },
  label: { ...type.label, marginBottom: 6 },
  hint: { ...type.caption, marginTop: 4 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 14, ...type.body },
  backdrop: { flex: 1, backgroundColor: palette.sheetScrim, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.xl + 2, borderTopRightRadius: radius.xl + 2, maxHeight: '92%', flexShrink: 1, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0 },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginTop: 10 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 12 },
  sheetTitle: { ...type.heading, flex: 1, marginRight: 12 },
  closeButton: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  sheetFooter: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 12, borderTopWidth: StyleSheet.hairlineWidth },
  typeRow: { flexDirection: 'row', gap: 10 },
  typeOption: { flex: 1, minHeight: 50, borderRadius: 14, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 10 },
  typeIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  empty: { borderWidth: 1, borderRadius: radius.lg, padding: 24, alignItems: 'center', marginVertical: 8 },
});

/**
 * Pill-shaped segmented control: one option selected, each option a 44dp-tall tab with an accessible selected state.
 *
 * Segments share the width equally by default. With `fitContent` each is as wide as its label needs (spare width is shared
 * out) and the row scrolls sideways when they do not all fit, so a label is never cut off at any width or font size.
 * `badges` puts a dot beside a label; its text is only spoken ("Expected, 1 pending").
 */
export function Segmented<T extends string>({ options, value, onChange, colors, fitContent, badges, disabled, purple = false }: {
  options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; colors: Colors; fitContent?: boolean; purple?: boolean; badges?: Partial<Record<T, string>>; disabled?: readonly T[];
}) {
  // The highlight is ONE view that slides between the segments (transform only, native driver); with reduce-motion it jumps.
  const reduce = useReduceMotion();
  const [width, setWidth] = useState(0);
  const [boxes, setBoxes] = useState<Record<string, { x: number; width: number }>>({});
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const x = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);
  const index = Math.max(0, options.findIndex(([k]) => k === value));
  const seg = options.length ? Math.max(0, width - 6) / options.length : 0;
  // Where the highlight goes: measured per segment when they differ in width, otherwise worked out from the equal share.
  const box = fitContent ? boxes[value] : undefined;
  const size = fitContent ? box?.width ?? 0 : seg;
  const target = fitContent ? box?.x ?? 0 : index * seg;
  useEffect(() => {
    if (!size) return;
    if (!placed.current || reduce) { x.setValue(target); placed.current = true; return; }
    Animated.spring(x, { toValue: target, stiffness: 340, damping: 30, mass: 1, overshootClamping: true, useNativeDriver: true }).start();
  }, [target, size, reduce, x]);
  // Keep the chosen tab on screen when the row scrolls (large fonts, or opened straight onto the last tab).
  useEffect(() => { if (box) scroller.current?.scrollTo({ x: Math.max(0, box.x - 24), animated: !reduce }); }, [box?.x, reduce]); // eslint-disable-line react-hooks/exhaustive-deps

  const track = { backgroundColor: palette.emeraldSoft, borderRadius: radius.pill } as const;
  const highlight = size > 0 ? <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 3, bottom: 3, left: fitContent ? 0 : 3, width: size, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, transform: [{ translateX: x }] }} /> : null;
  const segments = options.map(([k, label]) => {
    const on = value === k; const badge = badges?.[k]; const unavailable = disabled?.includes(k);
    return <Pressable key={k} disabled={unavailable} onPress={() => onChange(k)} accessibilityRole="tab" accessibilityState={{ selected: on, disabled: unavailable }} accessibilityLabel={badge ? `${label}, ${badge}` : label}
      onLayout={fitContent ? (e) => { const { x: left, width: w } = e.nativeEvent.layout; setBoxes((b) => (b[k]?.x === left && b[k]?.width === w ? b : { ...b, [k]: { x: left, width: w } })); } : undefined}
      style={[{ opacity: unavailable ? 0.4 : 1, minHeight: 44, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, backgroundColor: size > 0 ? 'transparent' : on ? colors.card : 'transparent', borderWidth: size > 0 ? 0 : on ? 1 : 0, borderColor: colors.border }, fitContent ? { flexGrow: 1, flexShrink: 0 } : { flex: 1 }]}>
      <Text style={{ ...type.chip, color: on ? (purple ? palette.report : palette.accentText) : colors.muted }} numberOfLines={1}>{label}</Text>
      {badge ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: purple ? palette.report : palette.emerald, marginLeft: space.xs }} /> : null}
    </Pressable>;
  });
  if (fitContent) return <View accessibilityRole="tablist" style={[track, { overflow: 'hidden' }]}>
    <ScrollView ref={scroller} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, flexDirection: 'row', padding: 3 }}>{highlight}{segments}</ScrollView>
  </View>;
  return <View accessibilityRole="tablist" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[track, { flexDirection: 'row', padding: 3 }]}>
    {highlight}{segments}
  </View>;
}

/** Gradient summary surface (the same treatment as the Home balance card): darkened accent shades, white text inside. */
export function HeroSurface({ children, style, accessibilityLabel, onPress }: { children: ReactNode; style?: ViewStyle; accessibilityLabel?: string; onPress?: () => void }) {
  const inner = <>
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
      <Defs><LinearGradient id="velnoraHero" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor={palette.heroStart} /><Stop offset="1" stopColor={palette.heroEnd} /></LinearGradient></Defs>
      <Path d="M0 0H2000V2000H0Z" fill="url(#velnoraHero)" />
    </Svg>
    {children}
  </>;
  const base: ViewStyle = { borderRadius: radius.xl, padding: space.xl, overflow: 'hidden', backgroundColor: palette.heroEnd };
  if (!onPress) return <View style={[base, style]}>{inner}</View>;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={({ pressed }) => [base, style, pressed && { opacity: 0.92 }]}>{inner}</Pressable>;
}
