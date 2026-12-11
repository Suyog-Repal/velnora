import { memo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { palette } from '../../theme';
import { currencySymbol, Input, Labeled, type Colors } from './common';

export const FormField = memo(function FormField({ label, colors, icon, tone, amount, trailing, compact, highlighted, ...props }: TextInputProps & {
  label: string; colors: Colors; icon?: ReactNode; tone?: string; amount?: boolean; trailing?: ReactNode; compact?: boolean; highlighted?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const focusHandlers = {
    onFocus: (event: Parameters<NonNullable<TextInputProps['onFocus']>>[0]) => { setFocused(true); props.onFocus?.(event); },
    onBlur: (event: Parameters<NonNullable<TextInputProps['onBlur']>>[0]) => { setFocused(false); props.onBlur?.(event); },
  };
  const fieldProps = { accessibilityLabel: label, selectionColor: palette.report, ...props, ...focusHandlers };
  const outlined = focused || highlighted;
  const field = <View style={{ minHeight: amount ? 72 : 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12,
    borderRadius: 16, borderWidth: outlined ? 1.5 : StyleSheet.hairlineWidth,
    borderColor: outlined ? palette.report : colors.border, backgroundColor: colors.card }}>
    {amount ? <Text style={{ fontSize: 25, color: tone ?? colors.muted }}>{currencySymbol()}</Text> : icon}
    {amount ? <TextInput {...fieldProps} placeholderTextColor={colors.muted}
      style={[{ flex: 1, minWidth: 0, minHeight: 68, paddingHorizontal: 0, paddingVertical: 8,
        fontSize: 36, color: tone ?? colors.text, fontWeight: '500', fontVariant: ['tabular-nums'] }, props.style]} />
      : <Input purple colors={colors} {...fieldProps}
        style={[{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 0, borderWidth: 0,
          backgroundColor: 'transparent', fontSize: 14, color: tone ?? colors.text }, props.style]} />}
    {trailing}
  </View>;
  if (compact) return <View style={{ gap: 6 }}>
    <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '500', marginLeft: 3 }}>{label}</Text>
    {field}
  </View>;
  return <Labeled label={label} colors={colors} sentence>{field}</Labeled>;
});

export const DeviceNote = memo(function DeviceNote({ colors, icon, children }: { colors: Colors; icon: ReactNode; children: ReactNode }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 8 }}>
    {icon}<Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>{children}</Text>
  </View>;
});
