import { useEffect, useId, useRef } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { StatusBar } from 'expo-status-bar';
import { ArrowDownLeft } from 'lucide-react-native';
import { Animated, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { control, palette, radius, tint } from '../../theme';
import { CURRENCIES } from '../ui/currency';
import { amountDisplay } from '../ui/displayModel';
import { MOTION, useReduceMotion } from '../ui/motion';
import { PurpleGradient } from '../ui/PurpleGradient';
import { WELCOME_GUTTER, welcomeColors, welcomeLayout, welcomeLightGradient } from './welcomeLayout';

type Props = { dark: boolean; onGetStarted: () => void; onSignIn: () => void; onGuest: () => void };

const inr = CURRENCIES[0];
const sampleBalance = amountDisplay(2_458_000, 'plain', inr).text;
const sampleExpense = amountDisplay(-42_000, 'signed', inr).text;
const sampleIncome = amountDisplay(4_200_000, 'signed', inr).text;

const welcomeBars = Platform.OS === 'android'
  ? requireOptionalNativeModule<{ setWelcomeStyle(darkIcons: boolean, background: string): Promise<void>; restore(): Promise<void> }>('VelnoraWelcomeBars')
  : null;

// Tabler outline icons (MIT), https://github.com/tabler/tabler-icons.
const kitchenPath = 'M19 3v12h-5c-.023 -3.681 .184 -7.406 5 -12m0 12v6h-1v-3m-10 -14v17m-3 -17v3a3 3 0 1 0 6 0v-3';
const phonePath = 'M6 5a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2v-14 M11 4h2 M12 17v.01';

function PreviewIcon({ path, size, color }: { path: string; size: number; color: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={path} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function WelcomeScreen({ dark, onGetStarted, onSignIn, onGuest }: Props) {
  const colors = welcomeColors(dark);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = welcomeLayout(width - insets.left - insets.right, height - insets.top - insets.bottom);
  const scaled = (size: number) => size * layout.scale;
  const reduce = useReduceMotion();
  const glowId = 'welcomeGlow' + useId().replace(/[^A-Za-z0-9_]/g, '');
  const values = useRef([0, 1, 2, 3].map(() => new Animated.Value(0))).current;

  useEffect(() => {
    void welcomeBars?.setWelcomeStyle(!dark, colors.canvas).catch(() => undefined);
    return () => { void welcomeBars?.restore().catch(() => undefined); };
  }, [colors.canvas, dark]);

  useEffect(() => {
    if (reduce) { values.forEach(v => { v.stopAnimation(); v.setValue(1); }); return; }
    const animation = Animated.stagger(40, values.map(v => Animated.timing(v, {
      toValue: 1, duration: 180, easing: MOTION.easeOut, useNativeDriver: true,
    })));
    animation.start();
    return () => animation.stop();
  }, [reduce, values]);

  const enter = (index: number) => ({
    opacity: values[index],
    transform: [{ translateY: values[index].interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
  });

  return <SafeAreaView style={[styles.safe, { backgroundColor: colors.canvas }]}>
    <StatusBar style={dark ? 'light' : 'dark'} />
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} bounces={false}>
      <View style={styles.brandRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image source={require('../../assets/velnora-mark.png')} style={styles.mark} resizeMode="contain" fadeDuration={0} />
        <Text style={[styles.wordmark, { color: colors.text }]} maxFontSizeMultiplier={1.2}>VELNORA</Text>
      </View>

      <View style={{ height: layout.height, marginTop: 26 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
        <Svg width={scaled(260)} height={scaled(260)} style={{ position: 'absolute', right: -scaled(60), top: scaled(40) }}>
          <Defs><RadialGradient id={glowId}>
            <Stop offset="0%" stopColor={colors.accent} stopOpacity={0.2} />
            <Stop offset="100%" stopColor={colors.accent} stopOpacity={0} />
          </RadialGradient></Defs>
          <Rect width="100%" height="100%" fill={'url(#' + glowId + ')'} />
        </Svg>
        <Animated.View style={[styles.balance, {
          width: layout.balanceWidth, height: layout.balanceHeight, borderRadius: scaled(24),
          paddingHorizontal: scaled(20), paddingVertical: scaled(18), backgroundColor: colors.gradientFallback,
        }, enter(0)]}>
          <PurpleGradient dark={dark} width={layout.balanceWidth} height={layout.balanceHeight} lightStops={welcomeLightGradient} />
          <Text allowFontScaling={false} numberOfLines={1} style={{ color: tint(colors.onPrimary, 0.9), fontSize: scaled(13) }}>Recorded balance</Text>
          <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, {
            color: colors.onPrimary, fontSize: scaled(34), marginTop: scaled(4), marginBottom: scaled(14),
          }]}>{sampleBalance}</Text>
          <View style={{ height: scaled(6), borderRadius: scaled(3), backgroundColor: tint(colors.onPrimary, 0.22), overflow: 'hidden' }}>
            <View style={{ width: '62%', height: '100%', borderRadius: scaled(3), backgroundColor: colors.onPrimary }} />
          </View>
        </Animated.View>

        <Animated.View style={[styles.transactions, {
          top: layout.transactionsTop, width: layout.transactionsWidth, minHeight: layout.transactionsHeight,
          borderRadius: scaled(22), paddingHorizontal: scaled(16), paddingVertical: scaled(14), gap: scaled(12),
          backgroundColor: colors.card, borderColor: colors.border,
          shadowColor: dark ? palette.black : colors.accent, shadowOpacity: dark ? 0.5 : 0.16,
        }, enter(1)]}>
          <View style={[styles.row, { gap: scaled(10) }]}>
            <View style={[styles.tile, { width: scaled(36), height: scaled(36), borderRadius: scaled(12), backgroundColor: tint(palette.foodOrange, 0.15) }]}>
              <PreviewIcon path={kitchenPath} size={scaled(18)} color={palette.foodOrange} />
            </View>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: colors.text, fontSize: scaled(15) }]}>Swiggy</Text>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.amount, { color: colors.text, fontSize: scaled(15) }]}>{sampleExpense}</Text>
          </View>
          <View style={[styles.row, { gap: scaled(10) }]}>
            <View style={[styles.tile, { width: scaled(36), height: scaled(36), borderRadius: scaled(12), backgroundColor: colors.successTint }]}>
              <ArrowDownLeft size={scaled(18)} color={colors.successText} />
            </View>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: colors.text, fontSize: scaled(15) }]}>Salary</Text>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.amount, { color: colors.successText, fontSize: scaled(15) }]}>{sampleIncome}</Text>
          </View>
        </Animated.View>
      </View>

      <Animated.View style={[styles.copy, enter(2)]}>
        <Text accessibilityRole="header" style={[styles.headline, { color: colors.text }]}>Your money, clearly.</Text>
        <Text style={[styles.support, { color: colors.muted }]}>Track spending, set budgets and see who owes whom. Private by default.</Text>
      </Animated.View>

      <Animated.View style={[styles.actions, enter(3)]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Get started" onPress={onGetStarted}
          style={[styles.button, { backgroundColor: colors.primary }]}>
          <Text style={[styles.buttonText, { color: colors.onPrimary }]}>Get started</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="I already have an account" onPress={onSignIn}
          style={[styles.button, styles.outline, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.buttonText, { color: colors.text }]}>I already have an account</Text>
        </Pressable>
        <Pressable accessibilityRole="link" accessibilityLabel="Continue without an account" onPress={onGuest} style={styles.link}>
          <Text style={[styles.linkText, { color: colors.accentText }]}>Continue without an account</Text>
        </Pressable>
        <View style={styles.note}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <PreviewIcon path={phonePath} size={15} color={colors.muted} />
          </View>
          <Text style={[styles.noteText, { color: colors.muted }]}>Without an account, data stays on this device.</Text>
        </View>
      </Animated.View>
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: WELCOME_GUTTER, paddingTop: 12, paddingBottom: 12 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: { width: 40, height: 36 },
  wordmark: { fontSize: 15, fontWeight: '600', letterSpacing: 4.8 },
  balance: { position: 'absolute', top: 0, right: 0, overflow: 'hidden' },
  amount: { fontWeight: '500', fontVariant: ['tabular-nums'] },
  transactions: {
    position: 'absolute', left: 0, borderWidth: StyleSheet.hairlineWidth,
    shadowOffset: { width: 0, height: 10 }, shadowRadius: 15, elevation: 6,
  },
  row: { flexDirection: 'row', alignItems: 'center' },
  tile: { alignItems: 'center', justifyContent: 'center' },
  rowName: { flex: 1, minWidth: 0, fontWeight: '500' },
  copy: { marginTop: 26 },
  headline: { fontSize: 32, lineHeight: 36.8, fontWeight: '500', marginBottom: 8 },
  support: { fontSize: 15, lineHeight: 22.5 },
  actions: { marginTop: 28 },
  button: { minHeight: control.buttonHeight, borderRadius: radius.pill, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  buttonText: { fontSize: 16, fontWeight: '500', textAlign: 'center' },
  outline: { marginTop: 12, borderWidth: StyleSheet.hairlineWidth },
  link: { minHeight: control.minTouch, marginTop: 18, alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
  linkText: { fontSize: 14, fontWeight: '500', textAlign: 'center' },
  note: { marginTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  noteText: { fontSize: 12, flexShrink: 1, textAlign: 'center' },
});
