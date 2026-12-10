import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chart, Home, LayoutGrid, Users, WalletCards } from '../../icons';
import { elevation, palette, radius, tint } from '../../theme';
import type { Colors } from '../ui/common';
import { useAnimateNext } from '../ui/rows';

export const floatingControls = { margin: 14, side: 12, navHeight: 62, fabGap: 12, fabSize: 52, contentGap: 16 } as const;
export const floatingFabOffset = floatingControls.margin + floatingControls.navHeight + floatingControls.fabGap;

const tabs = [
  ['home', Home, 'Home'],
  ['transactions', LayoutGrid, 'Transactions'],
  ['analytics', Chart, 'Analytics'],
  ['budgets', WalletCards, 'Budgets'],
  ['people', Users, 'People'],
] as const;
type NavTab = (typeof tabs)[number][0];

export const FloatingNav = memo(function FloatingNav({ active, onSelect, colors }: {
  active: NavTab | 'profile'; onSelect: (tab: NavTab) => void; colors: Colors;
}) {
  const { bottom } = useSafeAreaInsets();
  const animateNext = useAnimateNext(200);
  return <View accessibilityRole="tablist" style={[styles.nav, { bottom: bottom + floatingControls.margin, backgroundColor: colors.nav ?? colors.card, borderColor: colors.border }]}>
    {tabs.map(([tab, Icon, label]) => {
      const selected = active === tab;
      return <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={label}
        onPress={() => { if (!selected) animateNext(); onSelect(tab); }}
        style={({ pressed }) => [styles.tab, selected && { flex: 2.65, backgroundColor: tint(palette.report, 0.16) }, pressed && { opacity: 0.72 }]}>
        <Icon size={selected ? 20 : 22} color={selected ? palette.report : colors.muted} strokeWidth={2} />
        {selected && <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} style={[styles.label, { color: palette.report }]}>{label}</Text>}
      </Pressable>;
    })}
  </View>;
});

const styles = StyleSheet.create({
  nav: {
    position: 'absolute', left: floatingControls.side, right: floatingControls.side, height: floatingControls.navHeight,
    borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 6,
    flexDirection: 'row', alignItems: 'center', ...elevation.card,
  },
  tab: { flex: 1, minWidth: 44, minHeight: 44, paddingHorizontal: 4, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  label: { fontSize: 13, fontWeight: '500', flexShrink: 1 },
});
