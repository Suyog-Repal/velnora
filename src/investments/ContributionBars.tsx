import { memo } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { palette } from '../../theme';
import { AmountText } from '../ui/display';
import { formatPaise, type Colors } from '../ui/common';
import type { MonthBucket } from './analytics';
import { barHeight } from './displayModel';
export const ContributionBars = memo(function ContributionBars({ buckets, selected, onSelect, colors, panel = true }: {
  buckets: MonthBucket[]; selected: string | null; onSelect: (month: string) => void; colors: Colors; panel?: boolean;
}) {
  const max = Math.max(1, ...buckets.map(b => Math.max(b.contributedPaise, b.redeemedPaise)));
  const redeemed = buckets.some(b => b.redeemedPaise);
  const picked = buckets.find(b => b.month === selected);
  const long = buckets.length > 12;
  const chart = <View style={{ flexDirection: 'row', height: 160, width: long ? buckets.length * 40 : '100%', alignItems: 'flex-end' }}>
    {[0, 1, 2].map(i => <View key={i} pointerEvents="none" style={{ position: 'absolute', top: 15 + i * 45, left: 0, right: 0, height: 0.5, backgroundColor: colors.border }} />)}
    {buckets.map(b => {
      const active = selected === b.month;
      return <Pressable key={b.month} accessibilityRole="button" accessibilityState={{ selected: active }}
        accessibilityLabel={b.label + ', ' + formatPaise(b.contributedPaise) + ' contributed' + (redeemed ? ', ' + formatPaise(b.redeemedPaise) + ' redeemed' : '')}
        onPress={() => onSelect(b.month)} style={{ flex: 1, alignItems: 'center', minHeight: 44, paddingTop: 4 }}>
        <View style={{ width: '90%', alignItems: 'center', justifyContent: 'flex-end', height: 128, borderRadius: 10, backgroundColor: active ? palette.emeraldSoft : 'transparent' }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
            <View style={{ width: buckets.length > 8 || redeemed ? 10 : 26, height: barHeight(b.contributedPaise, max), backgroundColor: active ? palette.purpleFill : palette.chartBar, borderRadius: 7 }} />
            {redeemed && <View style={{ width: 10, height: barHeight(b.redeemedPaise, max), backgroundColor: palette.investmentText, borderRadius: 7 }} />}
          </View>
        </View>
        <View style={{ backgroundColor: active ? palette.purpleFill : 'transparent', borderRadius: 999, marginTop: 4, paddingVertical: 3, paddingHorizontal: 2 }}>
          <Text allowFontScaling={false} style={{ color: active ? palette.onNavy : colors.muted, fontSize: buckets.length > 8 ? 9 : 11 }}>{b.label.slice(0, 3)}</Text>
        </View>
      </Pressable>;
    })}
  </View>;
  return <View accessibilityLabel={'Monthly contributions. ' + (picked ? picked.label + ' selected, ' + formatPaise(picked.contributedPaise) + ' contributed.' : buckets.map(b => b.label).join(', '))}>
    {long ? <ScrollView horizontal>{chart}</ScrollView> : chart}
    {redeemed && <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>Contributed · Redeemed</Text>}
    {panel && picked && <View style={{ backgroundColor: colors.canvas, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <Text style={{ color: colors.text, fontSize: 13, fontWeight: '500', flex: 1 }}>{picked.label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><AmountText colors={colors} paise={picked.contributedPaise} sign="plain" style={{ fontSize: 13 }} /><Text style={{ color: colors.text, fontSize: 13 }}>contributed</Text></View>
    </View>}
  </View>;
});
