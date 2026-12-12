import { memo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Info, ShieldCheck, TrendingUp } from 'lucide-react-native';
import { palette } from '../../theme';
import type { Colors } from '../ui/common';
import { cardSurface } from '../ui/display';
import { PlatformLogo } from '../ui/PlatformLogo';
export const investmentStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  fill: { flex: 1, minWidth: 0 }, title: { fontSize: 15, fontWeight: '500', lineHeight: 20 },
  caption: { fontSize: 12, lineHeight: 17 }, section: { fontSize: 16, fontWeight: '500' },
});
export const FundTile = memo(function FundTile({ colors, platform, size = 44 }: { colors: Colors; platform?: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: 14, backgroundColor: palette.infoBg, alignItems: 'center', justifyContent: 'center' }}>
    <TrendingUp size={22} color={palette.investmentText} />
    {platform && <View style={{ position: 'absolute', right: -4, bottom: -4, borderRadius: 8, borderWidth: 1.5, borderColor: colors.card }}>
      <PlatformLogo name={platform} size={size > 40 ? 20 : 18} colors={colors} />
    </View>}
  </View>;
});
export function NoteCard({ colors, children, shield }: { colors: Colors; children: ReactNode; shield?: boolean }) {
  const Icon = shield ? ShieldCheck : Info;
  return <View style={{ backgroundColor: palette.neutralBg, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, marginTop: 16, flexDirection: 'row', gap: 10 }}>
    <Icon size={19} color={colors.muted} /><Text style={[investmentStyles.caption, { color: colors.muted, flex: 1 }]}>{children}</Text>
  </View>;
}
export const surface = (colors: Colors) => ({ ...cardSurface(colors), borderRadius: 20 });
