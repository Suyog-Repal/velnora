import { memo } from 'react';
import { Text, View } from 'react-native';
import { payeeAvatarTint, payeeInitials } from './payeeRowModel';

export const PayeeAvatar = memo(function PayeeAvatar({ name, size, dark }: { name: string; size: number; dark: boolean }) {
  const [backgroundColor, color] = payeeAvatarTint(name, dark);
  return <View style={{ width: size, height: size, borderRadius: size / 2, justifyContent: 'center', alignItems: 'center', backgroundColor }}>
    <Text style={{ color, fontSize: Math.round(size / 3), fontWeight: '600' }}>{payeeInitials(name)}</Text>
  </View>;
});
