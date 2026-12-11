import { memo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { palette } from '../../theme';
import { currencySymbol, Input, Labeled, type Colors } from './common';

export const FormField = memo(function FormField({ label, colors, icon, tone, amount, amountSign, ...props }: TextInputProps & {
  label: string; colors: Colors; icon?: ReactNode; tone?: string; amount?: boolean; amountSign?: string;
}) {
  const [focused, setFocused] = useState(false);
  return <Labeled label={label} colors={colors} sentence>
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12,
      borderRadius: 16, borderWidth: focused ? 1.5 : StyleSheet.hairlineWidth,
      borderColor: focused ? palette.report : colors.border, backgroundColor: colors.card }}>
      {amount ? <Text style={{ fontSize: 25, color: tone ?? colors.muted }}>{amountSign}{currencySymbol()}</Text> : icon}
      <Input purple colors={colors} accessibilityLabel={label} selectionColor={palette.report} {...props}
        onFocus={(event) => { setFocused(true); props.onFocus?.(event); }}
        onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
        style={{ flex: 1, minHeight: 46, paddingHorizontal: 0, borderWidth: 0, backgroundColor: 'transparent',
          fontSize: amount ? 36 : 14, color: tone ?? colors.text, fontWeight: amount ? '500' : '400' }} />
    </View>
  </Labeled>;
});

export const DeviceNote = memo(function DeviceNote({ colors, icon, children }: { colors: Colors; icon: ReactNode; children: ReactNode }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 8 }}>
    {icon}<Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>{children}</Text>
  </View>;
});
