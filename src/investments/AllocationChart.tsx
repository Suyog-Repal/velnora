import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { palette } from '../../theme';
import { AmountText } from '../ui/display';
import { toggleCategory } from '../ui/dashboardModel';
import { useAnimateNext } from '../ui/rows';
import { PlatformLogo } from '../ui/PlatformLogo';
import type { Colors } from '../ui/common';
import type { AllocationSlice } from './analytics';
import { percentLabel } from './displayModel';
export function AllocationChart({ slices, colors, platform }: { slices: AllocationSlice[]; colors: Colors; platform: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const animate = useAnimateNext(200);
  const pick = (key: string) => { animate(); setSelected(toggleCategory(selected, key)); };
  const active = slices.find(s => s.key === selected);
  const total = slices.reduce((sum, s) => sum + s.paise, 0);
  const inks = [palette.purpleFill, palette.chartBar, palette.investmentText, palette.report];
  let angle = -Math.PI / 2;
  return <>
    <View style={{ alignItems: 'center', marginVertical: 20 }}>
      <Svg width={170} height={170} viewBox="0 0 170 170" accessibilityLabel={'Allocation of recorded contributions. ' + (active?.label ?? 'All contributions')}>
        {slices.map((s, i) => {
          const sweep = s.paise / total * Math.PI * 2;
          const gap = Math.min(0.035, sweep * 0.2);
          const start = angle + gap / 2;
          const end = angle + sweep - gap / 2;
          angle += sweep;
          const point = (a: number) => [85 + 72 * Math.cos(a), 85 + 72 * Math.sin(a)].join(' ');
          return <Path key={s.key} d={'M ' + point(start) + ' A 72 72 0 ' + (sweep > Math.PI ? 1 : 0) + ' 1 ' + point(end)}
            fill="none" stroke={inks[i % inks.length]} strokeWidth={active?.key === s.key ? 23 : 20}
            opacity={!active || active.key === s.key ? 1 : 0.3} onPress={() => pick(s.key)} />;
        })}
      </Svg>
      <View pointerEvents="none" style={{ position: 'absolute', top: 46, width: 110, alignItems: 'center', gap: 3 }}>
        <Text style={{ fontSize: 11, color: colors.muted, textAlign: 'center' }}>{active?.label ?? 'Contributed'}</Text>
        <AmountText fit colors={colors} paise={active?.paise ?? total} sign="plain" style={{ fontSize: 22 }} />
      </View>
    </View>
    {slices.map((s, i) => <Pressable key={s.key} accessibilityRole="button" accessibilityState={{ selected: active?.key === s.key }} onPress={() => pick(s.key)}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderTopWidth: 0.5, borderColor: colors.border, opacity: !active || active.key === s.key ? 1 : 0.3 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: inks[i % inks.length] }} />
      {platform && <PlatformLogo name={s.label} colors={colors} size={24} />}
      <Text style={{ flex: 1, minWidth: 0, color: colors.text, fontSize: 14 }}>{s.label}</Text>
      <Text style={{ fontSize: 12, color: colors.muted }}>{percentLabel(s.tenths)}</Text>
      <View style={{ minWidth: 52, maxWidth: '35%', alignItems: 'flex-end' }}><AmountText fit colors={colors} paise={s.paise} sign="plain" style={{ fontSize: 14 }} /></View>
    </Pressable>)}
  </>;
}
