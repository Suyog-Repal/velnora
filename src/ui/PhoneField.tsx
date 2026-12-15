import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CheckCircle2, ChevronDown } from 'lucide-react-native';
import { palette, tint } from '../../theme';
import type { Colors } from './common';
import { formatContactPhone } from '../services/expectedPhone';

const CODES = ['+91', '+1', '+44', '+61', '+65', '+971', '+81', '+49', '+33'];

export function PhoneField({ value, onChangeText, dialCode, onDialCode, colors, saved = false, error = false, autoFocus = false, onEdit, showLabel = true }: {
  value: string; onChangeText: (value: string) => void; dialCode: string; onDialCode: (code: string) => void;
  colors: Colors; saved?: boolean; error?: boolean; autoFocus?: boolean; onEdit?: () => void; showLabel?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState(false);
  const [custom, setCustom] = useState(false);
  return <View style={{ gap: 6 }}>
    {showLabel && <Text style={{ color: colors.text, fontSize: 13, fontWeight: '500', marginLeft: 3 }}>Phone <Text style={{ color: colors.muted, fontWeight: '400' }}>· optional</Text></Text>}
    {saved ? <Pressable accessibilityRole="button" accessibilityLabel="Edit phone number" onPress={onEdit}
      style={{ minHeight: 46, borderRadius: 15, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.card }}>
      <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>{formatContactPhone(value)}</Text>
      <CheckCircle2 size={20} color={palette.incomeText} accessibilityLabel="Saved" />
    </Pressable> : <View style={{ minHeight: 46, borderRadius: 15, borderWidth: focused ? 1.5 : StyleSheet.hairlineWidth,
      borderColor: focused ? palette.report : colors.border, backgroundColor: colors.card, flexDirection: 'row', alignItems: 'center' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Choose country code" onPress={() => setMenu(!menu)}
        style={{ minHeight: 44, minWidth: 58, paddingHorizontal: 8, flexDirection: 'row', gap: 2, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>{dialCode}</Text><ChevronDown size={12} color={colors.muted} />
      </Pressable>
      <View style={{ height: 22, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: colors.border }} />
      <TextInput accessibilityLabel="Phone number" value={value.startsWith(dialCode) ? value.slice(dialCode.length) : value} onChangeText={onChangeText} autoFocus={autoFocus} keyboardType="phone-pad"
        placeholder="Add phone number" placeholderTextColor={colors.muted} selectionColor={palette.report}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, color: colors.text, fontSize: 15 }} />
    </View>}
    {menu && !saved && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
      {CODES.map((code) => <Pressable key={code} accessibilityRole="button" accessibilityLabel={`Country code ${code}`}
        onPress={() => { onDialCode(code); setMenu(false); }} style={{ minHeight: 44, minWidth: 48, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: tint(palette.report, 0.12) }}>
        <Text style={{ color: palette.report, fontSize: 13 }}>{code}</Text>
      </Pressable>)}
      <Pressable accessibilityRole="button" accessibilityLabel="Other country code" onPress={() => setCustom(!custom)}
        style={{ minHeight: 44, paddingHorizontal: 12, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: tint(palette.report, 0.12) }}>
        <Text style={{ color: palette.report, fontSize: 13 }}>Other</Text>
      </Pressable>
      {custom && <TextInput accessibilityLabel="Country code" keyboardType="phone-pad" value={dialCode} onChangeText={onDialCode}
        style={{ minHeight: 44, minWidth: 70, paddingHorizontal: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, color: colors.text }} />}
    </View>}
    {error && <Text accessibilityLiveRegion="polite" style={{ color: palette.expenseText, fontSize: 12 }}>Enter a valid phone number</Text>}
  </View>;
}
