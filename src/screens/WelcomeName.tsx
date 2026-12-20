/** The guest name step. Both fields are saved together as one local display name. */
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { control, palette, radius } from '../../theme';
import { WELCOME_GUTTER, welcomeColors } from './welcomeLayout';
import { NAME_MAX_LENGTH, normalizeDisplayName } from '../services/profileService';

type Props = { dark: boolean; onContinue: (name: string) => Promise<void> | void; onBack: () => void };

function NameBackdrop({ dark }: { dark: boolean }) {
  return <Svg pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0 }} width="100%" height={360} viewBox="0 0 430 360" preserveAspectRatio="xMidYMin slice" accessibilityElementsHidden>
    <Defs><LinearGradient id="nameLines" x1="0" y1="0" x2="0" y2="1">
      <Stop offset="0" stopColor={dark ? palette.purpleGradientBright : palette.purpleFill} stopOpacity={dark ? 0.34 : 0.17} />
      <Stop offset="1" stopColor={dark ? palette.purpleGradientBright : palette.purpleFill} stopOpacity="0" />
    </LinearGradient></Defs>
    <Path d="M-70 84 L128 -20 M-52 166 L178 38 L212 -28 M-40 244 L203 110 L265 -24 M-18 318 L260 162 L336 -30 M80 356 L310 226 L404 -16 M240 364 L376 288 L470 94" stroke="url(#nameLines)" strokeWidth="1.2" fill="none" />
  </Svg>;
}

export function WelcomeName({ dark, onContinue, onBack }: Props) {
  const c = welcomeColors(dark);
  const { height } = useWindowDimensions();
  const lastInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [focused, setFocused] = useState<'first' | 'last' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const firstPart = first.trim();
  const lastPart = last.trim();
  const name = firstPart && lastPart ? normalizeDisplayName(`${firstPart} ${lastPart}`) : null;
  const valid = name !== null && !busy;
  const tooLong = firstPart.length + lastPart.length + 1 > NAME_MAX_LENGTH;

  const submit = async () => {
    if (!name || busy) return;
    setBusy(true); setFailed(false);
    try { await onContinue(name); } catch { setFailed(true); setBusy(false); }
  };

  const s = useMemo(() => StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.canvas },
    content: { flexGrow: 1, paddingHorizontal: WELCOME_GUTTER, paddingTop: Math.min(165, Math.max(108, height * 0.16)), paddingBottom: 28 },
    back: { position: 'absolute', top: 8, left: 16, minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', zIndex: 1 },
    backText: { color: c.muted, fontSize: 30, lineHeight: 34 },
    headline: { color: c.accentText, fontSize: 31, lineHeight: 39, fontWeight: '700', textAlign: 'center' },
    fields: { marginTop: 54 },
    label: { color: c.muted, fontSize: 16, lineHeight: 22, marginBottom: 12 },
    secondLabel: { marginTop: 26 },
    input: { height: 60, borderRadius: radius.md, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.input, color: c.text, fontSize: 20, paddingHorizontal: 20 },
    focusedInput: { borderColor: c.accent },
    error: { color: palette.expenseText, fontSize: 13, marginTop: 10 },
    spacer: { flex: 1, minHeight: 36 },
    button: { minHeight: control.buttonHeight, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: c.primary, paddingHorizontal: 16 },
    buttonText: { color: c.onPrimary, fontSize: 18, fontWeight: '600' },
  }), [c, height]);

  return <SafeAreaView style={s.safe}>
    <StatusBar style={dark ? 'light' : 'dark'} />
    <NameBackdrop dark={dark} />
    <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={s.back} hitSlop={8}><Text style={s.backText}>‹</Text></Pressable>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Text style={s.headline} accessibilityRole="header" maxFontSizeMultiplier={1.3}>Enter Full Name</Text>
        <View style={s.fields}>
          <Text style={s.label}>First name</Text>
          <TextInput style={[s.input, focused === 'first' && s.focusedInput]} value={first}
            onChangeText={(value) => { setFirst(value); setFailed(false); }}
            autoCapitalize="words" autoCorrect={false} autoComplete="given-name" textContentType="givenName"
            returnKeyType="next" onSubmitEditing={() => lastInput.current?.focus()} maxLength={NAME_MAX_LENGTH}
            accessibilityLabel="First name" onFocus={() => setFocused('first')} onBlur={() => setFocused(null)} />
          <Text style={[s.label, s.secondLabel]}>Last name</Text>
          <TextInput ref={lastInput} style={[s.input, focused === 'last' && s.focusedInput]} value={last}
            onChangeText={(value) => { setLast(value); setFailed(false); }}
            autoCapitalize="words" autoCorrect={false} autoComplete="family-name" textContentType="familyName"
            returnKeyType="done" onSubmitEditing={() => void submit()} maxLength={NAME_MAX_LENGTH}
            accessibilityLabel="Last name" onFocus={() => setFocused('last')} onBlur={() => setFocused(null)} />
          {tooLong ? <Text style={s.error}>Use {NAME_MAX_LENGTH} characters or fewer for your full name.</Text> : null}
          {failed ? <Text style={s.error}>Couldn't save your name. Please try again.</Text> : null}
        </View>
        <View style={s.spacer} />
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !valid }} disabled={!valid} onPress={() => void submit()}
          style={({ pressed }) => [s.button, !valid && { opacity: 0.4 }, pressed && { opacity: 0.85 }]}>
          <Text style={s.buttonText}>Next</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
