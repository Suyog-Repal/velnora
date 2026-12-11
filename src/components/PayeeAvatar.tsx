import { palette } from '../../theme';
import { memo } from 'react';
import { Text, View } from 'react-native';
import { payeeAvatarTint, payeeInitials } from './payeeRowModel';

export const PayeeAvatar = memo(function PayeeAvatar({ name, size, dark, chip, initials }: { name: string; size: number; dark: boolean; chip?: 'selected' | 'neutral'; initials?: string }) {
  const [tintedBackground, tintedText] = payeeAvatarTint(name, dark);
  const backgroundColor = chip === 'selected' ? palette.purpleFill : chip === 'neutral' ? (dark ? palette.darkElevated : palette.canvas2) : tintedBackground;
  const color = chip === 'selected' ? palette.onNavy : chip === 'neutral' ? (dark ? palette.darkMuted : palette.muted) : tintedText;
  return <View style={{ width: size, height: size, borderRadius: size / 2, justifyContent: 'center', alignItems: 'center', backgroundColor }}>
    <Text style={{ color, fontSize: Math.round(size / 3), fontWeight: '600' }}>{initials ?? payeeInitials(name)}</Text>
  </View>;
});
